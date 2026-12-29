// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Mtk from 'gi://Mtk';

// Which part of a stage view the frame being painted draws again. Shell
// draws only the redraw clip; the framebuffer around it holds the last
// finished frame.

// The stage view that paints into the framebuffer, or null for any other
// (a screenshot, an offscreen redirect).
export function framebufferView(framebuffer) {
    return global.stage.peek_stage_views().find(view => view.get_framebuffer() === framebuffer) ?? null;
}

export function viewNames() {
    return global.stage.peek_stage_views().map(view => view.name);
}

// The parts of a box {left, top, right, bottom} of the view's framebuffer
// that lie in the redraw clip, in whole framebuffer pixels. The clip is in
// stage pixels. Mtk.Region returns its rectangles and extents by value,
// which crashes GJS, so an iterator reads them.
export function redrawnParts(clip, view, box) {
    const parts = [];
    const {layout, scale} = view;
    const iterator = new Mtk.RegionIterator();
    for (iterator.init(clip); !iterator.at_end(); iterator.next()) {
        const {x, y, width, height} = iterator.rectangle;
        const left = Math.max(box.left, Math.ceil((x - layout.x) * scale));
        const top = Math.max(box.top, Math.ceil((y - layout.y) * scale));
        const right = Math.min(box.right, Math.floor((x + width - layout.x) * scale));
        const bottom = Math.min(box.bottom, Math.floor((y + height - layout.y) * scale));
        if (right > left && bottom > top)
            parts.push({left, top, right, bottom});
    }
    return parts;
}
