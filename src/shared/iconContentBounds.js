// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// The part of an icon image that shows, and how far "Normalize icon sizes"
// enlarges it. Plain data in and out, so the preferences and the tests can
// load it without Shell.

// Alpha (of 255) a pixel needs to count as content: the faint edge of a soft
// shadow and the anti-aliasing around the artwork stay margin.
export const CONTENT_ALPHA_THRESHOLD = 40;

// The most an icon is enlarged.
export const MAX_CONTENT_SCALE = 2;

// The bounds of the pixels of an alpha plane (one byte per pixel, rows
// without padding) that reach the threshold, as {left, top, right, bottom}
// in pixels with right and bottom exclusive; null when none does.
export function alphaBounds(alpha, width, height, threshold = CONTENT_ALPHA_THRESHOLD) {
    let left = width;
    let right = -1;
    let top = -1;
    let bottom = -1;
    for (let y = 0; y < height; y++) {
        const row = y * width;
        let first = -1;
        let last = -1;
        for (let x = 0; x < width; x++) {
            if (alpha[row + x] < threshold)
                continue;
            if (first < 0)
                first = x;
            last = x;
        }
        if (first < 0)
            continue;
        if (top < 0)
            top = y;
        bottom = y;
        left = Math.min(left, first);
        right = Math.max(right, last);
    }
    return top < 0 ? null : {left, top, right: right + 1, bottom: bottom + 1};
}

// Bounds in pixels of an image as fractions of the square St draws it in:
// the side is the longer side of the image, which sits in the middle.
export function squareBounds(bounds, width, height) {
    if (!bounds)
        return null;

    const side = Math.max(width, height);
    const offsetX = (side - width) / 2;
    const offsetY = (side - height) / 2;
    return {
        left: (bounds.left + offsetX) / side,
        top: (bounds.top + offsetY) / side,
        right: (bounds.right + offsetX) / side,
        bottom: (bounds.bottom + offsetY) / side,
    };
}

// The bounds that hold both; either may be null.
export function unionBounds(first, second) {
    if (!first || !second)
        return first ?? second ?? null;

    return {
        left: Math.min(first.left, second.left),
        top: Math.min(first.top, second.top),
        right: Math.max(first.right, second.right),
        bottom: Math.max(first.bottom, second.bottom),
    };
}

// How a square slot of `side` pixels draws content with these fractional
// bounds: the longer side of the content fills the slot (at most `cap`
// times its size) around the middle of the content. {scale, x, y}: the
// middle of the content as fractions. A growth of less than a pixel keeps
// the icon as it is, so an icon that fills its slot draws unchanged.
export function contentFit(bounds, side, cap = MAX_CONTENT_SCALE) {
    if (!bounds)
        return null;

    const extent = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top);
    if (extent <= 0)
        return null;

    const scale = Math.min(cap, 1 / extent);
    if ((scale - 1) * side < 1)
        return null;

    return {
        scale,
        x: (bounds.left + bounds.right) / 2,
        y: (bounds.top + bounds.bottom) / 2,
    };
}

// The transform, as point' = translation + scale * point in the slot's
// coordinates, that draws a fit in the square {x, y, side} of a slot: the
// middle of the content goes to the middle of the square, and the image
// starts on a whole pixel so the enlarged raster is not resampled across
// pixels.
export function contentTransform(fit, square) {
    const {x, y, side} = square;
    const scale = fit.scale;
    const translation = (start, middle) => {
        const shift = start + side / 2 - scale * (start + middle * side);
        const origin = shift + scale * start;
        return shift + Math.round(origin) - origin;
    };
    return {scale, x: translation(x, fit.x), y: translation(y, fit.y)};
}
