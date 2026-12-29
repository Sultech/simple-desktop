// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// A grid of equal cells that drops columns where the width is too narrow
// for them, so the cells (cards, tiles, buttons) never overflow the window
// and their text is never cut (tests/textCrop.js checks it).

import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';

const WrappingGridLayout = GObject.registerClass(
class WrappingGridLayout extends Gtk.LayoutManager {
    constructor({columns, spacing, fill, xalign}) {
        super();
        this._columns = columns;
        this._spacing = spacing;
        this._fill = fill;
        this._xalign = xalign;
    }

    vfunc_get_request_mode() {
        return Gtk.SizeRequestMode.HEIGHT_FOR_WIDTH;
    }

    _cells(widget) {
        const cells = [];
        for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
            if (child.should_layout())
                cells.push(child);
        }
        return cells;
    }

    // The widest minimum and natural width of a cell.
    _cellWidths(cells) {
        let [minimum, natural] = [0, 0];
        for (const cell of cells) {
            const [cellMinimum, cellNatural] = cell.measure(Gtk.Orientation.HORIZONTAL, -1);
            minimum = Math.max(minimum, cellMinimum);
            natural = Math.max(natural, cellNatural);
        }
        return {minimum, natural};
    }

    // As many columns as fit the width at the widest minimum, up to the
    // columns asked for; the width of a column.
    _grid(cells, width) {
        const {minimum, natural} = this._cellWidths(cells);
        let columns = Math.max(Math.min(this._columns, cells.length), 1);
        while (columns > 1 && columns * minimum + (columns - 1) * this._spacing > width)
            columns--;
        const room = Math.floor((width - (columns - 1) * this._spacing) / columns);
        return {columns, cellWidth: this._fill ? Math.max(room, minimum) : Math.max(Math.min(natural, room), minimum)};
    }

    _rowHeights(cells, columns, cellWidth) {
        const heights = [];
        cells.forEach((cell, index) => {
            const row = Math.floor(index / columns);
            const [, natural] = cell.measure(Gtk.Orientation.VERTICAL, cellWidth);
            heights[row] = Math.max(heights[row] ?? 0, natural);
        });
        return heights;
    }

    vfunc_measure(widget, orientation, forSize) {
        const cells = this._cells(widget);
        if (!cells.length)
            return [0, 0, -1, -1];
        if (orientation === Gtk.Orientation.HORIZONTAL) {
            const {minimum, natural} = this._cellWidths(cells);
            const columns = Math.min(this._columns, cells.length);
            return [minimum, columns * natural + (columns - 1) * this._spacing, -1, -1];
        }
        const width = forSize < 0 ? widget.measure(Gtk.Orientation.HORIZONTAL, -1)[1] : forSize;
        const {columns, cellWidth} = this._grid(cells, width);
        const heights = this._rowHeights(cells, columns, cellWidth);
        const height = heights.reduce((sum, row) => sum + row, 0) + (heights.length - 1) * this._spacing;
        return [height, height, -1, -1];
    }

    vfunc_allocate(widget, width, height) {
        const cells = this._cells(widget);
        if (!cells.length)
            return;
        const {columns, cellWidth} = this._grid(cells, width);
        const heights = this._rowHeights(cells, columns, cellWidth);
        const rtl = widget.get_direction() === Gtk.TextDirection.RTL;
        let y = 0;
        heights.forEach((rowHeight, row) => {
            const rowCells = cells.slice(row * columns, (row + 1) * columns);
            const used = rowCells.length * cellWidth + (rowCells.length - 1) * this._spacing;
            // Mirrored as a whole for right-to-left text.
            const start = Math.max(0, (width - used) * this._xalign);
            rowCells.forEach((cell, column) => {
                const x = start + column * (cellWidth + this._spacing);
                const point = new Graphene.Point({x: rtl ? width - x - cellWidth : x, y});
                cell.allocate(cellWidth, rowHeight, -1, new Gsk.Transform().translate(point));
            });
            y += rowHeight + this._spacing;
        });
    }
});

// columns: the most columns; fill: the cells share the whole width (else
// each keeps its natural width, the row aligned by xalign).
export function wrappingGrid(children, {columns = children.length, spacing = 12, fill = true, xalign = 1, ...props} = {}) {
    const grid = new Gtk.Box({
        ...props,
        layout_manager: new WrappingGridLayout({columns, spacing, fill, xalign}),
    });
    for (const child of children)
        grid.append(child);
    return grid;
}
