// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Gdk from 'gi://Gdk';
import Graphene from 'gi://Graphene';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

// Drag and drop for the rows that have move up/down buttons. A row is
// dragged by its move buttons and dropped before or after another row of
// the same list; the move itself repeats the row's one-step move, so it
// keeps every rule the buttons follow (locked items, sections).

const EDGE_SIZE = 48;
const MAX_SCROLL_STEP = 20;
const CSS = `
row.simple-taskbar-drop-before { box-shadow: inset 0 2px 0 0 @accent_color; }
row.simple-taskbar-drop-after { box-shadow: inset 0 -2px 0 0 @accent_color; }
`;

let cssLoaded = false;
let dragged = null;
const scrollTracking = new WeakSet();

function loadCss() {
    if (cssLoaded)
        return;

    const display = Gdk.Display.get_default();
    if (!display)
        return;

    const provider = new Gtk.CssProvider();
    provider.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(display, provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    cssLoaded = true;
}

function clearDropHint(row) {
    row.remove_css_class('simple-taskbar-drop-before');
    row.remove_css_class('simple-taskbar-drop-after');
}

function dropAfter(row, y) {
    return y > row.get_height() / 2;
}

function canDrop(row) {
    return dragged && dragged.row !== row &&
        dragged.row.get_parent() === row.get_parent();
}

// Scrolls the page while the pointer is near its top or bottom edge.
function trackScrolling(scrolled) {
    if (scrollTracking.has(scrolled))
        return;

    scrollTracking.add(scrolled);
    const motion = new Gtk.DropControllerMotion();
    motion.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
    let pointerY = null;
    let timeoutId = 0;
    const stop = () => {
        pointerY = null;
        if (timeoutId) {
            GLib.source_remove(timeoutId);
            timeoutId = 0;
        }
    };
    const step = () => {
        if (!dragged || pointerY === null) {
            timeoutId = 0;
            return GLib.SOURCE_REMOVE;
        }

        const height = scrolled.get_height();
        let delta = 0;
        if (pointerY < EDGE_SIZE)
            delta = -(EDGE_SIZE - pointerY) / EDGE_SIZE;
        else if (pointerY > height - EDGE_SIZE)
            delta = (pointerY - (height - EDGE_SIZE)) / EDGE_SIZE;
        if (delta) {
            const adjustment = scrolled.get_vadjustment();
            adjustment.value = Math.max(adjustment.lower, Math.min(
                adjustment.upper - adjustment.page_size,
                adjustment.value + Math.min(1, Math.abs(delta)) * Math.sign(delta) * MAX_SCROLL_STEP));
        }
        return GLib.SOURCE_CONTINUE;
    };
    motion.connect('motion', (_controller, _x, y) => {
        pointerY = y;
        if (dragged && !timeoutId)
            timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, step);
    });
    motion.connect('leave', stop);
    scrolled.connect('destroy', stop);
    scrolled.add_controller(motion);
}

function moveRowTo(row, id, moveItem, index) {
    while (row.get_index() !== index) {
        const previous = row.get_index();
        moveItem(id, index < previous ? -1 : 1);
        if (row.get_index() === previous)
            break;
    }
}

export function connectRowDragReorder(id, controls, moveItem) {
    const {row} = controls;
    const handle = controls.upButton.get_parent();
    if (!handle)
        return;

    loadCss();
    const source = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
    source.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
    source.connect('prepare', (_source, x, y) => {
        dragged = {row, id, moveItem, x, y};
        return Gdk.ContentProvider.new_for_value(id);
    });
    source.connect('drag-begin', () => {
        const [, point] = handle.compute_point(row, new Graphene.Point({
            x: dragged?.x ?? 0,
            y: dragged?.y ?? 0,
        }));
        source.set_icon(new Gtk.WidgetPaintable({widget: row}),
            Math.round(point?.x ?? 0), Math.round(point?.y ?? 0));
        const scrolled = row.get_ancestor(Gtk.ScrolledWindow.$gtype);
        if (scrolled)
            trackScrolling(scrolled);
    });
    source.connect('drag-end', () => {
        dragged = null;
    });
    handle.add_controller(source);

    const target = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
    const hint = (y) => {
        clearDropHint(row);
        if (!canDrop(row))
            return 0;

        row.add_css_class(dropAfter(row, y)
            ? 'simple-taskbar-drop-after'
            : 'simple-taskbar-drop-before');
        return Gdk.DragAction.MOVE;
    };
    target.connect('enter', (_target, _x, y) => hint(y));
    target.connect('motion', (_target, _x, y) => hint(y));
    target.connect('leave', () => clearDropHint(row));
    target.connect('drop', (_target, _value, _x, y) => {
        clearDropHint(row);
        if (!canDrop(row))
            return false;

        const {row: draggedRow, id: draggedId, moveItem: draggedMove} = dragged;
        const from = draggedRow.get_index();
        const to = row.get_index();
        const after = dropAfter(row, y);
        let index;
        if (from < to)
            index = after ? to : to - 1;
        else
            index = after ? to + 1 : to;
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            moveRowTo(draggedRow, draggedId, draggedMove, index);
            return GLib.SOURCE_REMOVE;
        });
        return true;
    });
    row.add_controller(target);
}
