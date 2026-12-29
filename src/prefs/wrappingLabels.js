// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// Labels that wrap onto more lines, between words only, where GTK and
// libadwaita would cut or overflow them: no text of the preferences is cut
// or broken inside a word (tests/textCrop.js checks both). A label that
// wraps by word and then by character asks for the width of one character,
// so a row squeezes it to a letter a line (Acrylic drawn as A-cr-yli-c);
// wrapped between words it asks for its longest word.

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

export function wrappingLabel(props = {}) {
    return new Gtk.Label({
        wrap: true,
        wrap_mode: Pango.WrapMode.WORD,
        natural_wrap_mode: Gtk.NaturalWrapMode.NONE,
        ...props,
    });
}

// The items of a list of strings, each in a wrapping label.
function wrappingFactory() {
    const factory = new Gtk.SignalListItemFactory();
    factory.connect('setup', (_factory, item) => item.set_child(wrappingLabel({xalign: 0})));
    factory.connect('bind', (_factory, item) => {
        item.get_child().label = item.get_item()?.string ?? '';
    });
    return factory;
}

// The value a drop-down (Gtk.DropDown or Adw.ComboRow) shows wraps, and
// so does each item of its list, check mark included.
export function wrapChoiceValue(dropDown) {
    if (dropDown instanceof Adw.ComboRow)
        dropDown.list_factory = wrappingListFactory();
    else if (!dropDown.list_factory)
        dropDown.list_factory = dropDown.factory;
    dropDown.factory = wrappingFactory();
}

// Gives its child a natural width of at least width; the minimum stays the
// child's, so its text can wrap where the room is narrower.
const NaturalWidthLayout = GObject.registerClass(
class NaturalWidthLayout extends Gtk.LayoutManager {
    constructor(width) {
        super();
        this._width = width;
    }

    vfunc_get_request_mode() {
        return Gtk.SizeRequestMode.HEIGHT_FOR_WIDTH;
    }

    vfunc_measure(widget, orientation, forSize) {
        const child = widget.get_first_child();
        if (!child?.visible)
            return [0, 0, -1, -1];
        const [minimum, natural] = child.measure(orientation, forSize);
        return [minimum, orientation === Gtk.Orientation.HORIZONTAL ? Math.max(natural, this._width) : natural,
            -1, -1];
    }

    vfunc_allocate(widget, width, height, baseline) {
        widget.get_first_child()?.allocate(width, height, baseline, null);
    }
});

export function naturalWidthAtLeast(child, width) {
    return new Adw.Bin({child, valign: child.valign, layout_manager: new NaturalWidthLayout(width)});
}

// The title and subtitle of a header bar in the look of Adw.WindowTitle,
// each wrapping onto more lines where Adw.WindowTitle cuts it.
export const WrappingWindowTitle = GObject.registerClass(
class WrappingWindowTitle extends Gtk.Box {
    constructor({title = '', subtitle = ''} = {}) {
        super({orientation: Gtk.Orientation.VERTICAL, valign: Gtk.Align.CENTER});
        const line = cssClass => wrappingLabel({justify: Gtk.Justification.CENTER, css_classes: [cssClass]});
        this._title = line('title');
        this._subtitle = line('subtitle');
        this.append(this._title);
        this.append(this._subtitle);
        this.title = title;
        this.subtitle = subtitle;
    }

    get title() {
        return this._title.label;
    }

    set title(title) {
        this._title.label = title;
        this._title.visible = Boolean(title);
    }

    get subtitle() {
        return this._subtitle.label;
    }

    set subtitle(subtitle) {
        this._subtitle.label = subtitle;
        this._subtitle.visible = Boolean(subtitle);
    }
});

// A header bar whose title is that of its navigation page, wrapped.
export function wrappingHeaderBar(page, props = {}) {
    const title = new WrappingWindowTitle({title: page.title});
    page.connect('notify::title', () => {
        title.title = page.title;
    });
    return new Adw.HeaderBar({...props, title_widget: title});
}

// Turns the labels libadwaita cuts with an ellipsis (group titles, button
// rows, banner buttons) under root into labels that wrap. Each asks for
// the width of its text on one line, as wrappingLabel does, and wraps only
// where its row is narrower: a label whose natural width follows its wrap
// mode asks for little more than its longest word, and a centred button
// row gave "Restore original" two lines in a full-width row. Entry rows and
// the placeholder of an entry keep their single line, which the entry lays
// out itself. The labels libadwaita wraps itself (the titles and subtitles
// of rows) wrap by word and then by character: they wrap between words
// only, as wrappingLabel does.
export function wrapCutLabels(root) {
    const visit = widget => {
        if (widget instanceof Adw.EntryRow || widget instanceof Gtk.Text)
            return;
        if (widget instanceof Gtk.Label && widget.ellipsize !== Pango.EllipsizeMode.NONE) {
            widget.ellipsize = Pango.EllipsizeMode.NONE;
            widget.wrap = true;
            widget.wrap_mode = Pango.WrapMode.WORD;
            widget.natural_wrap_mode = Gtk.NaturalWrapMode.NONE;
        } else if (widget instanceof Gtk.Label && widget.wrap && widget.wrap_mode === Pango.WrapMode.WORD_CHAR) {
            widget.wrap_mode = Pango.WrapMode.WORD;
        }
        for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
            visit(child);
    };
    visit(root);
}

// The list of an Adw.ComboRow in the look of its own, a check mark on the
// selected item, with each item wrapping where libadwaita cuts it. The
// stylesheet hides the mark of the rows not selected
// (preferencesLayout.js:STYLESHEET): a handler would hold the row, which
// holds the factory, and GTK runs the handlers of an item while it frees it.
function wrappingListFactory() {
    const factory = new Gtk.SignalListItemFactory();
    factory.connect('setup', (_factory, item) => {
        const box = new Gtk.Box({spacing: 6});
        box.append(wrappingLabel({xalign: 0, hexpand: true, max_width_chars: 40}));
        box.append(new Gtk.Image({
            icon_name: 'object-select-symbolic',
            accessible_role: Gtk.AccessibleRole.PRESENTATION,
            css_classes: ['simple-taskbar-choice-check'],
        }));
        item.set_child(box);
    });
    factory.connect('bind', (_factory, item) => {
        item.get_child().get_first_child().label = item.get_item()?.string ?? '';
    });
    return factory;
}

// Gives a wrapping child the height of the width it was last given, for a
// parent that asks for a height without a width (the toast overlay) and
// would otherwise give it the height of one line.
const LastWidthLayout = GObject.registerClass(
class LastWidthLayout extends Gtk.LayoutManager {
    vfunc_get_request_mode() {
        return Gtk.SizeRequestMode.HEIGHT_FOR_WIDTH;
    }

    vfunc_measure(widget, orientation, forSize) {
        const child = widget.get_first_child();
        if (!child?.visible)
            return [0, 0, -1, -1];
        if (orientation === Gtk.Orientation.VERTICAL && forSize < 0 && this._width)
            forSize = this._width;
        const [minimum, natural] = child.measure(orientation, forSize);
        return [minimum, natural, -1, -1];
    }

    vfunc_allocate(widget, width, height, baseline) {
        const child = widget.get_first_child();
        child?.allocate(width, height, baseline, null);
        if (!child || width === this._width)
            return;
        this._width = width;
        const [needed] = child.measure(Gtk.Orientation.VERTICAL, width);
        if (needed === this._height)
            return;
        // Measured again with the new width, once: the same width asks for
        // the same height.
        this._height = needed;
        widget._relayout ??= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            widget._relayout = null;
            widget.queue_resize();
            return GLib.SOURCE_REMOVE;
        });
    }
});

export function heightFollowsWidth(child) {
    const bin = new Adw.Bin({child, layout_manager: new LastWidthLayout()});
    bin.connect('destroy', () => {
        if (bin._relayout)
            GLib.source_remove(bin._relayout);
        bin._relayout = null;
    });
    return bin;
}
