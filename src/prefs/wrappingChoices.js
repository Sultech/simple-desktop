// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// Switchers of choices that never cut a label: the choices wrap onto as
// many rows as the width needs, each row a connected group.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

const ROW_SPACING = 6;
// The room a choice takes around its label (padding and separator), for
// the balance of the rows only: the fit is measured.
const CHOICE_PADDING = 26;

// The rows of each layout: for one row up to one choice per row, the
// split of the choices in order whose widest row is narrowest, each
// different split once.
function splits(widths) {
    const count = widths.length;
    const sum = (from, to) => widths.slice(from, to).reduce((total, width) => total + width, 0);
    const result = [];
    const seen = new Set();
    for (let rows = 1; rows <= count; rows++) {
        // best[i][r]: the narrowest widest row of choices i… in r rows.
        const best = Array.from({length: count + 1}, () => new Array(rows + 1).fill(null));
        best[count][0] = {width: 0, cuts: []};
        for (let r = 1; r <= rows; r++) {
            for (let start = count - 1; start >= 0; start--) {
                for (let end = start + 1; end <= count; end++) {
                    const rest = best[end][r - 1];
                    if (!rest)
                        continue;
                    const width = Math.max(sum(start, end), rest.width);
                    if (!best[start][r] || width < best[start][r].width)
                        best[start][r] = {width, cuts: [end, ...rest.cuts]};
                }
            }
        }
        const split = best[0][rows];
        if (!split)
            continue;
        const key = split.cuts.join();
        if (seen.has(key))
            continue;
        seen.add(key);
        result.push(split.cuts);
    }
    return result;
}

// Shows the first layout whose rows fit the width in full, else the last
// (one choice per row). The narrowest a switcher gets is its widest
// choice. Hidden layouts stay out of focus and of the accessibility tree.
const LayoutPicker = GObject.registerClass(
class LayoutPicker extends Gtk.LayoutManager {
    vfunc_get_request_mode() {
        return Gtk.SizeRequestMode.HEIGHT_FOR_WIDTH;
    }

    _layouts(widget) {
        const layouts = [];
        for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
            if (child.visible)
                layouts.push(child);
        }
        return layouts;
    }

    _pick(widget, width) {
        const layouts = this._layouts(widget);
        if (width < 0)
            return layouts[0] ?? null;
        return layouts.find(layout => layout.measure(Gtk.Orientation.HORIZONTAL, -1)[1] <= width) ??
            layouts.at(-1) ?? null;
    }

    vfunc_measure(widget, orientation, forSize) {
        const layouts = this._layouts(widget);
        if (!layouts.length)
            return [0, 0, -1, -1];
        if (orientation === Gtk.Orientation.HORIZONTAL) {
            const widths = layouts.map(layout => layout.measure(orientation, -1)[1]);
            return [Math.min(...widths), widths[0], -1, -1];
        }
        const [minimum, natural] = this._pick(widget, forSize).measure(orientation, -1);
        return [minimum, natural, -1, -1];
    }

    vfunc_allocate(widget, width, height, _baseline) {
        const shown = this._pick(widget, width);
        if (shown && !shown.get_child_visible()) {
            // Hiding the layout with the focus takes the focus away.
            const focused = widget._focusedName();
            for (const layout of this._layouts(widget)) {
                layout.set_child_visible(layout === shown);
                layout.update_state([Gtk.AccessibleState.HIDDEN], [layout !== shown]);
            }
            if (focused)
                widget._refocus(focused);
        }
        shown?.allocate(width, height, -1, null);
    }
});

// Layouts of the same choices, the first that fits shown (LayoutPicker).
// A subclass builds them with _addLayouts; _entries() gives the buttons
// of the layout shown, in order, with their row and name.
const WrappingChoices = GObject.registerClass(
class WrappingChoices extends Gtk.Box {
    constructor(params = {}) {
        super({...params, layout_manager: new LayoutPicker()});
        this._layouts = [];
        this._focusId = 0;
        this.connect('destroy', () => {
            if (this._focusId)
                GLib.source_remove(this._focusId);
            this._focusId = 0;
        });
    }

    // buildRow(choices) returns {row, entries: [{button, name}]} for the
    // choices of one row.
    _addLayouts(choices, labelOf, buildRow) {
        const widths = choices.map(choice => this.create_pango_layout(labelOf(choice)).get_pixel_size()[0] +
            CHOICE_PADDING);
        for (const cuts of splits(widths)) {
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: ROW_SPACING});
            box._entries = [];
            let start = 0;
            for (const end of cuts) {
                const {row, entries} = buildRow(choices.slice(start, end), box);
                box.append(row);
                box._entries.push(...entries.map(entry => ({...entry, row})));
                start = end;
            }
            box.set_child_visible(false);
            this.append(box);
            this._layouts.push(box);
        }
    }

    _entries() {
        return this._layouts.find(box => box.get_child_visible())?._entries ?? [];
    }

    _focused() {
        const focus = this.get_root()?.get_focus();
        return this._entries().findIndex(({button}) => focus && (focus === button || focus.is_ancestor(button)));
    }

    _focusButton(index) {
        const entries = this._entries();
        if (!entries.length)
            return false;
        return entries[Math.max(0, Math.min(index, entries.length - 1))].button.grab_focus();
    }

    // The name of the choice with the focus, or null.
    _focusedName() {
        return this._entries()[this._focused()]?.name ?? null;
    }

    // Gives the focus to a choice once the layout shown changed.
    _refocus(name) {
        if (this._focusId)
            GLib.source_remove(this._focusId);
        this._focusId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._focusId = 0;
            this._focusButton(Math.max(this._entries().findIndex(entry => entry.name === name), 0));
            return GLib.SOURCE_REMOVE;
        });
    }
});

// The buttons Adw.ToggleGroup holds, in the order of its toggles.
function toggleButtons(group) {
    const buttons = [];
    for (let child = group.get_first_child(); child; child = child.get_next_sibling()) {
        if (child instanceof Gtk.ToggleButton)
            buttons.push(child);
    }
    return buttons.map((button, index) => ({button, name: group.get_toggle(index).name}));
}

// A switcher like Adw.ToggleGroup: one toggle group per row, one choice
// active across the rows.
export const WrappingToggleGroup = GObject.registerClass({
    Properties: {
        'active-name': GObject.ParamSpec.string('active-name', null, null,
            GObject.ParamFlags.READWRITE | GObject.ParamFlags.EXPLICIT_NOTIFY, null),
    },
}, class WrappingToggleGroup extends WrappingChoices {
    // choices: [name, label] pairs.
    constructor(choices, active) {
        super({accessible_role: Gtk.AccessibleRole.GROUP});
        this._names = choices.map(([name]) => name);
        this._activeName = null;
        this._syncing = false;
        this._groups = [];
        this._addLayouts(choices, ([, label]) => label, rowChoices => {
            const row = new Adw.ToggleGroup({halign: Gtk.Align.CENTER, homogeneous: false});
            for (const [name, label] of rowChoices)
                row.add(new Adw.Toggle({name, label}));
            row.active = Gtk.INVALID_LIST_POSITION;
            row.connect('notify::active-name', () => {
                if (!this._syncing && row.active_name)
                    this.active_name = row.active_name;
            });
            this._groups.push(row);
            return {row, entries: toggleButtons(row)};
        });
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_keys, keyval) => this._onKey(keyval));
        this.add_controller(keys);
        this.active_name = active;
    }

    get active_name() {
        return this._activeName;
    }

    set active_name(name) {
        if (!this._names.includes(name) || name === this._activeName)
            return;
        this._activeName = name;
        this._syncing = true;
        try {
            for (const group of this._groups) {
                if (group.get_toggle_by_name(name))
                    group.active_name = name;
                else
                    group.active = Gtk.INVALID_LIST_POSITION;
            }
        } finally {
            this._syncing = false;
        }
        this.notify('active-name');
    }

    // One stop for Tab, on the active choice; the arrows move along the
    // choices across the rows, Up and Down to the row above or below,
    // Home and End to the first and the last.
    vfunc_focus(direction) {
        const entries = this._entries();
        if (!entries.length)
            return false;
        const current = this._focused();
        const D = Gtk.DirectionType;
        if (direction === D.TAB_FORWARD || direction === D.TAB_BACKWARD) {
            if (current >= 0)
                return false;
            return this._focusButton(Math.max(0, entries.findIndex(({name}) => name === this._activeName)));
        }
        if (current < 0)
            return this._focusButton(0);
        const rtl = this.get_direction() === Gtk.TextDirection.RTL;
        const forward = direction === (rtl ? D.LEFT : D.RIGHT);
        const backward = direction === (rtl ? D.RIGHT : D.LEFT);
        if (forward || backward) {
            const next = current + (forward ? 1 : -1);
            return next >= 0 && next < entries.length ? this._focusButton(next) : false;
        }
        const rows = [...new Set(entries.map(({row}) => row))];
        const rowIndex = rows.indexOf(entries[current].row) + (direction === D.DOWN ? 1 : -1);
        if (rowIndex < 0 || rowIndex >= rows.length)
            return false;
        // The choice of that row nearest to the focused one.
        const center = entry => {
            const [, bounds] = entry.button.compute_bounds(this);
            return bounds.get_x() + bounds.get_width() / 2;
        };
        const from = center(entries[current]);
        const candidates = entries.map((entry, index) => ({entry, index}))
            .filter(({entry}) => entry.row === rows[rowIndex]);
        const nearest = candidates.reduce((best, candidate) =>
            Math.abs(center(candidate.entry) - from) < Math.abs(center(best.entry) - from) ? candidate : best);
        return this._focusButton(nearest.index);
    }

    _onKey(keyval) {
        if (this._focused() < 0)
            return false;
        if (keyval === Gdk.KEY_Home)
            return this._focusButton(0);
        if (keyval === Gdk.KEY_End)
            return this._focusButton(this._entries().length - 1);
        return false;
    }
});

// Linked toggle buttons of choices, one row of them per row of the
// layout; onSelected(value) runs on a choice of the user, setActive(value)
// shows a value (none active for a value without a button). The focus
// moves along the buttons as in one linked box.
export const WrappingToggleButtons = GObject.registerClass(
class WrappingToggleButtons extends WrappingChoices {
    // choices: {value, label} objects.
    constructor(choices, onSelected, {homogeneous = false} = {}) {
        super({valign: Gtk.Align.CENTER});
        this._buttons = new Map(choices.map(({value}) => [value, []]));
        this._syncing = false;
        this._addLayouts(choices, ({label}) => label, (rowChoices, layout) => {
            const row = new Gtk.Box({homogeneous, halign: Gtk.Align.END, css_classes: ['linked']});
            const entries = rowChoices.map(({value, label}) => {
                const button = new Gtk.ToggleButton({label, group: layout._group ?? null});
                layout._group ??= button;
                button.connect('toggled', () => {
                    if (this._syncing || !button.active)
                        return;
                    this.setActive(value);
                    onSelected(value);
                });
                this._buttons.get(value).push(button);
                row.append(button);
                return {button, name: value};
            });
            return {row, entries};
        });
    }

    // The buttons of a value, one in each layout.
    buttonsOf(value) {
        return this._buttons.get(value) ?? [];
    }

    setActive(value) {
        this._syncing = true;
        try {
            for (const [choice, buttons] of this._buttons) {
                for (const button of buttons) {
                    if (choice === value)
                        button.active = true;
                    else if (!this._buttons.has(value))
                        button.active = false;
                }
            }
        } finally {
            this._syncing = false;
        }
    }
});
