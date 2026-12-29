// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// The outline of an icon image as a closed line, for the attention spark
// that runs along the icon's edge. Plain data in and out, so the preferences
// and the tests can load it without Shell.

// Alpha (of 255) a pixel needs to be inside: the soft shadow many icons draw
// below themselves stays outside.
const INSIDE_ALPHA = 96;
// Shapes smaller than this many pixels are specks, not parts of the icon.
const MIN_SHAPE_AREA = 6;
// Gaps up to twice this many pixels between the shapes of an icon close.
const MAX_CLOSE_RADIUS = 3;
const POINT_COUNT = 96;
// The line is smoothed at twice its final number of points.
const FINE_COUNT = POINT_COUNT * 2;
const SMOOTH_PASSES = 3;

// The steps of the boundary through a cell of four pixels, by which of them
// are inside (top left 8, top right 4, bottom right 2, bottom left 1), from
// edge to edge with the inside on the right, so an outer boundary runs
// clockwise.
const CELL_STEPS = [
    '', 'LB', 'BR', 'LR', 'RT', 'RBLT', 'BT', 'LT',
    'TL', 'TB', 'TRBL', 'TR', 'RL', 'RB', 'BL', '',
];

// The closed boundary lines of a field (width * height values) at the inside
// alpha, in pixels; pixel centers lie at half values. Outside is 0.
function boundaries(field, width, height) {
    const value = (x, y) => x < 0 || y < 0 || x >= width || y >= height ? 0 : field[y * width + x];
    const columns = width + 2;
    // Every edge between two pixels has a number and one step that leaves it.
    const across = (x, y) => ((y + 1) * columns + x + 1) * 2;
    const next = new Map();
    const points = new Map();
    const crossing = (from, to) => (INSIDE_ALPHA - from) / (to - from);
    for (let y = -1; y < height; y++) {
        for (let x = -1; x < width; x++) {
            const topLeft = value(x, y);
            const topRight = value(x + 1, y);
            const bottomRight = value(x + 1, y + 1);
            const bottomLeft = value(x, y + 1);
            const steps = CELL_STEPS[(topLeft >= INSIDE_ALPHA ? 8 : 0) + (topRight >= INSIDE_ALPHA ? 4 : 0) +
                (bottomRight >= INSIDE_ALPHA ? 2 : 0) + (bottomLeft >= INSIDE_ALPHA ? 1 : 0)];
            const edge = side => {
                switch (side) {
                case 'T':
                    return [across(x, y), () => [x + 0.5 + crossing(topLeft, topRight), y + 0.5]];
                case 'B':
                    return [across(x, y + 1), () => [x + 0.5 + crossing(bottomLeft, bottomRight), y + 1.5]];
                case 'L':
                    return [across(x, y) + 1, () => [x + 0.5, y + 0.5 + crossing(topLeft, bottomLeft)]];
                default:
                    return [across(x + 1, y) + 1, () => [x + 1.5, y + 0.5 + crossing(topRight, bottomRight)]];
                }
            };
            for (let index = 0; index < steps.length; index += 2) {
                const [from, point] = edge(steps[index]);
                next.set(from, edge(steps[index + 1])[0]);
                points.set(from, point());
            }
        }
    }

    const lines = [];
    while (next.size) {
        const line = [];
        let [edge] = next.keys();
        while (next.has(edge)) {
            line.push(points.get(edge));
            const following = next.get(edge);
            next.delete(edge);
            edge = following;
        }
        lines.push(line);
    }
    return lines;
}

// The area inside a line: positive clockwise, negative for a hole.
function lineArea(points) {
    let sum = 0;
    points.forEach(([x, y], index) => {
        const [nextX, nextY] = points[(index + 1) % points.length];
        sum += x * nextY - nextX * y;
    });
    return sum / 2;
}

const shapesOf = (field, width, height) => boundaries(field, width, height)
    .filter(line => lineArea(line) >= MIN_SHAPE_AREA);

// The field with the gaps between its shapes filled: every pixel no disc of
// this radius outside the shapes reaches.
function closeGaps(field, width, height, radius) {
    const margin = radius + 1;
    const wide = width + margin * 2;
    const high = height + margin * 2;
    const disc = [];
    for (let y = -radius; y <= radius; y++) {
        for (let x = -radius; x <= radius; x++) {
            if (x * x + y * y <= radius * radius + 1)
                disc.push([x, y]);
        }
    }
    const grown = new Uint8Array(wide * high);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (field[y * width + x] < INSIDE_ALPHA)
                continue;
            for (const [dx, dy] of disc)
                grown[(y + margin + dy) * wide + x + margin + dx] = 1;
        }
    }
    return field.map((alpha, index) => {
        const x = index % width + margin;
        const y = Math.floor(index / width) + margin;
        return alpha < INSIDE_ALPHA && disc.every(([dx, dy]) => grown[(y + dy) * wide + x + dx])
            ? 255 : alpha;
    });
}

// The convex hull of points, clockwise.
function convexHull(points) {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = ordered => {
        const chain = [];
        for (const point of ordered) {
            while (chain.length > 1) {
                const [ax, ay] = chain[chain.length - 2];
                const [bx, by] = chain[chain.length - 1];
                if ((bx - ax) * (point[1] - ay) - (by - ay) * (point[0] - ax) > 0)
                    break;
                chain.pop();
            }
            chain.push(point);
        }
        return chain.slice(0, -1);
    };
    return [...half(sorted), ...half(sorted.reverse())];
}

// A closed line as count points at equal distances, from its highest point
// above the middle of its width.
function resample(points, count) {
    const xs = points.map(([x]) => x);
    const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
    let start = null;
    points.forEach(([x, y], index) => {
        const [nextX, nextY] = points[(index + 1) % points.length];
        if ((x <= middle) === (nextX <= middle))
            return;
        const top = y + (nextY - y) * (middle - x) / (nextX - x);
        if (!start || top < start.point[1])
            start = {index, point: [middle, top]};
    });
    if (!start)
        return null;

    const line = [start.point, ...points.slice(start.index + 1), ...points.slice(0, start.index + 1), start.point];
    const {distances, length} = measure(line);
    const result = [];
    let index = 0;
    for (let step = 0; step < count; step++) {
        const distance = length * step / count;
        while (index < line.length - 2 && distances[index + 1] <= distance)
            index++;
        const [x, y] = line[index];
        const [nextX, nextY] = line[index + 1];
        const part = distances[index + 1] - distances[index];
        const share = part > 0 ? (distance - distances[index]) / part : 0;
        result.push([x + (nextX - x) * share, y + (nextY - y) * share]);
    }
    return result;
}

function smooth(points) {
    const count = points.length;
    return points.map(([x, y], index) => {
        const before = points[(index + count - 1) % count];
        const after = points[(index + 1) % count];
        return [(before[0] + 2 * x + after[0]) / 4, (before[1] + 2 * y + after[1]) / 4];
    });
}

// The distance of each point along the line, and the length of the line.
function measure(points) {
    const distances = [0];
    for (let index = 1; index < points.length; index++) {
        distances.push(distances[index - 1] +
            Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
    }
    return {distances, length: distances[distances.length - 1]};
}

// The outline of an alpha plane (one byte per pixel, rows without padding)
// as {points, distances, length}: a closed line that runs clockwise from the
// top middle and ends on its first point, in fractions of the square the
// image is drawn in (as iconContentBounds.js:squareBounds). An icon of
// several shapes gives the line around all of them. Null for an image that
// shows nothing or fills its whole square, which has no edge of its own.
export function iconOutline(alpha, width, height) {
    if (alpha.every(value => value >= INSIDE_ALPHA))
        return null;

    let shapes = shapesOf(alpha, width, height);
    if (!shapes.length)
        return null;
    const parts = shapes;
    for (let radius = 1; shapes.length > 1 && radius <= MAX_CLOSE_RADIUS; radius++)
        shapes = shapesOf(closeGaps(alpha, width, height, radius), width, height);
    let line = resample(shapes.length === 1 ? shapes[0] : convexHull(parts.flat()), FINE_COUNT);
    for (let pass = 0; line && pass < SMOOTH_PASSES; pass++)
        line = smooth(line);
    line = line && resample(line, POINT_COUNT);
    if (!line)
        return null;

    const side = Math.max(width, height);
    const fraction = (value, size) => Math.max(0, Math.min(1, (value + (side - size) / 2) / side));
    const points = [...line, line[0]].map(([x, y]) => [fraction(x, width), fraction(y, height)]);
    return {points, ...measure(points)};
}

// The point at a distance along an outline, in its fractions.
export function outlinePoint({points, distances}, distance) {
    let low = 0;
    let high = points.length - 2;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (distances[middle] <= distance)
            low = middle;
        else
            high = middle - 1;
    }
    const [x, y] = points[low];
    const [nextX, nextY] = points[low + 1];
    const part = distances[low + 1] - distances[low];
    const share = part > 0 ? Math.min(1, (distance - distances[low]) / part) : 0;
    return [x + (nextX - x) * share, y + (nextY - y) * share];
}
