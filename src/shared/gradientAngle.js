// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// The angle of a gradient is a CSS angle: 180 runs from the top to the
// bottom, 90 from the left to the right, 0 from the bottom to the top and
// 270 from the right to the left. The mid point is where the two colors meet,
// in percent of the way from the first color to the second.
export const DEFAULT_GRADIENT_ANGLE = 180;
export const DEFAULT_GRADIENT_MIDPOINT = 50;

export function normalizeAngle(angle) {
    return ((Math.round(angle) % 360) + 360) % 360;
}

// The angle a vertical or horizontal gradient direction had.
export function directionAngle(direction) {
    return direction === 'horizontal' ? 90 : DEFAULT_GRADIENT_ANGLE;
}

// The gradient of the theme engine nearest to an angle: it runs only from
// the top or from the left, so the colors swap for the other two ways.
export function gradientAxis(angle) {
    const quarter = Math.round(normalizeAngle(angle) / 90) % 4;
    return {
        direction: quarter % 2 ? 'horizontal' : 'vertical',
        reversed: quarter === 0 || quarter === 3,
    };
}

// Whether the theme engine draws this gradient exactly as it is.
export function isAxisGradient(angle, midpoint) {
    return normalizeAngle(angle) % 90 === 0 && midpoint === DEFAULT_GRADIENT_MIDPOINT;
}

// Style-owned keys keep the exact angle beside the St direction, including
// the light siblings and the keys remapped by the dock and highlight scopes.
export function gradientGeometryKey(directionKey, field) {
    return directionKey.replace(/gradient-direction(?=-light$|$)/, `gradient-${field}`);
}

export function readGradient(settings, directionKey) {
    return {
        angle: settings.get_int(gradientGeometryKey(directionKey, 'angle')),
        midpoint: settings.get_int(gradientGeometryKey(directionKey, 'midpoint')),
    };
}
