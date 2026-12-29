// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Sub-pixel epsilon so 32-bit float projection in Clutter's pick stack does
// not drop an integer boundary pixel between an item and its reach rectangle.
const PICK_EPSILON = 0.01;

// An invisible chrome area that gives the pointer to other actors over
// rectangles of the stage. Its pick names the target of each rectangle, so
// a hover, press or click there reaches the target through the target's
// own handlers, as if the pointer were on it; the area draws nothing and
// the target keeps its size. The area spans bounds (stage coordinates),
// which also make it part of the input region over windows. reaches()
// gives the rectangles at pick time, [{target, x, y, width, height}] in
// stage coordinates, so they follow the targets as they move.
export const PointerReachArea = GObject.registerClass(
class PointerReachArea extends Clutter.Actor {
    _init(name, reaches) {
        super._init({name, reactive: true, visible: false});
        this._reaches = reaches;
        // Shell takes the chrome down at shutdown without destroy().
        this.connect('destroy', () => {
            this._reaches = null;
        });
        Main.layoutManager.addChrome(this);
    }

    setBounds(bounds) {
        if (!this._reaches)
            return;
        this.visible = Boolean(bounds);
        if (!bounds)
            return;
        this.set_position(bounds.x, bounds.y);
        this.set_size(bounds.width, bounds.height);
    }

    // For tests: the rectangles as the pick sees them now.
    currentReaches() {
        return this._reaches && this.visible ? this._reaches() : [];
    }

    vfunc_pick(pickContext) {
        const [x, y] = [this.x, this.y];
        for (const {target, ...rect} of this.currentReaches()) {
            if (rect.width <= 0 || rect.height <= 0 || !target.mapped || !target.reactive)
                continue;
            pickContext.log_pick(new Clutter.ActorBox({
                x1: rect.x - x - PICK_EPSILON,
                y1: rect.y - y - PICK_EPSILON,
                x2: rect.x - x + rect.width + PICK_EPSILON,
                y2: rect.y - y + rect.height + PICK_EPSILON,
            }), target);
        }
    }

    destroy() {
        if (this._reaches)
            Main.layoutManager.removeChrome(this);
        super.destroy();
    }
});

// Calls changed once per frame, before the redraw, whenever an actor or
// one of the actors it sits in moves, resizes, hides or fades, or the
// monitors change: a hidden bar slides its items away by moving or hiding
// an actor they sit in.
export class ActorGeometryWatch {
    constructor(changed) {
        this._changed = changed;
        this._actor = null;
        this._watched = [];
        this._laterId = 0;
        Main.layoutManager.connectObject('monitors-changed', () => this.queue(), this);
    }

    get actor() {
        return this._actor;
    }

    watch(actor) {
        this._unwatch();
        this._actor = actor;
        actor?.connectObject(
            'notify::mapped', () => this.queue(),
            'parent-set', () => this._watchAncestors(),
            'destroy', () => this.watch(null),
            this);
        this._watchAncestors();
    }

    queue() {
        if (this._laterId)
            return;

        this._laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterId = 0;
            this._changed?.();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._laterId)
            global.compositor.get_laters().remove(this._laterId);
        this._laterId = 0;
        this._unwatch();
        Main.layoutManager.disconnectObject(this);
        this._changed = null;
    }

    // The actor and every actor it sits in.
    _watchAncestors() {
        this._unwatchAncestors();
        for (let actor = this._actor; actor; actor = actor.get_parent()) {
            for (const property of WATCHED_PROPERTIES)
                this._watched.push([actor, actor.connect(`notify::${property}`, () => this.queue())]);
        }
        this.queue();
    }

    _unwatchAncestors() {
        for (const [actor, id] of this._watched)
            actor.disconnect(id);
        this._watched = [];
    }

    _unwatch() {
        this._unwatchAncestors();
        this._actor?.disconnectObject(this);
        this._actor = null;
    }
}

const WATCHED_PROPERTIES = ['allocation', 'translation-x', 'translation-y', 'visible', 'opacity'];

// The stage rectangle of an actor, rounded.
export function stageRect(actor) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    const [x1, y1, x2, y2] = [Math.round(x), Math.round(y), Math.round(x + width), Math.round(y + height)];
    return {x1, y1, x2, y2};
}

// Whether an actor shows on screen: mapped, with a size, not faded out.
export function actorShown(actor) {
    return Boolean(actor?.mapped) && actor.width > 0 && actor.height > 0 && actor.get_paint_opacity() > 0;
}
