// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// The alignment of the text of a style: where a label puts its text in the
// room its element gives it. A style keeps each axis apart (null = as the
// element draws it); the style keys of a place hold both as one string,
// "<horizontal> <vertical>" with '-' for an axis left alone, '' for none.

export const TEXT_HALIGNS = Object.freeze(['left', 'center', 'right']);
export const TEXT_VALIGNS = Object.freeze(['top', 'center', 'bottom']);

// The inherited St properties that carry the alignment to the labels of an
// element (labelTextAlign.js), as 0, 0.5 or 1.
export const TEXT_HALIGN_PROPERTY = '-simple-taskbar-text-halign';
export const TEXT_VALIGN_PROPERTY = '-simple-taskbar-text-valign';

const FRACTIONS = [0, 0.5, 1];

export function textAlignText(halign, valign) {
    return halign || valign ? `${halign ?? '-'} ${valign ?? '-'}` : '';
}

export function parseTextAlign(text) {
    const [halign, valign] = (typeof text === 'string' ? text : '').split(' ');
    return {
        halign: TEXT_HALIGNS.includes(halign) ? halign : null,
        valign: TEXT_VALIGNS.includes(valign) ? valign : null,
    };
}

// The alignment as a fraction of the free room (0 = start), or null.
export function alignFraction(value) {
    const index = Math.max(TEXT_HALIGNS.indexOf(value), TEXT_VALIGNS.indexOf(value));
    return index < 0 ? null : FRACTIONS[index];
}

export function textAlignCss(text) {
    const {halign, valign} = parseTextAlign(text);
    let css = '';
    if (halign)
        css += `${TEXT_HALIGN_PROPERTY}: ${alignFraction(halign)}; `;
    if (valign)
        css += `${TEXT_VALIGN_PROPERTY}: ${alignFraction(valign)}; `;
    return css;
}
