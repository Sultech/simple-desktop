// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ControlsState} from 'resource:///org/gnome/shell/ui/overviewControls.js';

const KEY = 'app-grid-close-on-empty-click';
// A press that moves further than this before its release is a drag.
const CLICK_DISTANCE = 8;

// Closes the app grid when a click or tap lands on empty space: one that
// nothing under the pointer took. The press and release both bubble up to
// the overview controls unhandled; icons, buttons, the dash, the search
// entry and the workspace views keep their own clicks. Shell 48 lacks the
// click gestures of newer versions, so this reads plain events.
export class AppGridEmptyClick {
    constructor(settings) {
        this._settings = settings;
        this._controls = null;
        this._press = null;
    }

    enable() {
        this._controls = Main.overview._overview?._controls ?? null;
        this._controls?.connectObject(
            'button-press-event', (_actor, event) => this._onPress(event),
            'button-release-event', (_actor, event) => this._onRelease(event),
            'motion-event', (_actor, event) => this._onMotion(event),
            'touch-event', (_actor, event) => this._onTouch(event),
            this
        );
    }

    destroy() {
        this._controls?.disconnectObject(this);
        this._controls = null;
        this._press = null;
        this._settings = null;
    }

    _onPress(event) {
        this._press = event.get_button() === Clutter.BUTTON_PRIMARY ? this._start(event) : null;
        return Clutter.EVENT_PROPAGATE;
    }

    _onRelease(event) {
        if (event.get_button() === Clutter.BUTTON_PRIMARY)
            this._finish(event);
        this._press = null;
        return Clutter.EVENT_PROPAGATE;
    }

    _onMotion(event) {
        if (this._press && this._movedFrom(this._press, event))
            this._press = null;
        return Clutter.EVENT_PROPAGATE;
    }

    _onTouch(event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            // A second finger is not a tap.
            this._press = this._press ? null : this._start(event);
        else if (type === Clutter.EventType.TOUCH_UPDATE)
            this._onMotion(event);
        else if (type === Clutter.EventType.TOUCH_END)
            this._finish(event);
        if (type === Clutter.EventType.TOUCH_END || type === Clutter.EventType.TOUCH_CANCEL)
            this._press = null;
        return Clutter.EVENT_PROPAGATE;
    }

    _start(event) {
        if (!this._settings.get_boolean(KEY) || !this._appGridShown() ||
            !this._isEmpty(global.stage.get_event_actor(event)))
            return null;
        const [x, y] = event.get_coords();
        return {x, y};
    }

    _finish(event) {
        const press = this._press;
        if (!press || !this._appGridShown() || !this._isEmpty(global.stage.get_event_actor(event)))
            return;
        if (!this._movedFrom(press, event))
            Main.overview.hide();
    }

    _movedFrom(press, event) {
        const [x, y] = event.get_coords();
        return Math.hypot(x - press.x, y - press.y) > CLICK_DISTANCE;
    }

    _appGridShown() {
        const controls = this._controls;
        return Main.overview.visible && !Main.overview.animationInProgress &&
            !controls._searchController?.searchActive &&
            controls._stateAdjustment?.value === ControlsState.APP_GRID;
    }

    // Whether the actor is empty space of the app grid: nothing between it
    // and the controls is a button or one of the overview's other parts.
    _isEmpty(actor) {
        const controls = this._controls;
        const parts = [controls.dash, controls._searchEntryBin, controls._workspacesDisplay,
            controls._thumbnailsBox].filter(Boolean);
        for (let current = actor; current && current !== controls; current = current.get_parent()) {
            if (current instanceof St.Button || current instanceof St.Entry || parts.includes(current))
                return false;
        }
        return Boolean(actor);
    }
}
