// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import GLib from 'gi://GLib';

const CLOCK_ESCAPES = {
    'n': '\n',
    't': '\t',
    '\\': '\\',
};

function expandClockEscapes(pattern) {
    return pattern.replace(/\\([nt\\])/g, (_match, code) => CLOCK_ESCAPES[code]);
}

// Returns null for an empty or invalid pattern.
export function formatClockPattern(dateTime, pattern) {
    return pattern ? dateTime.format(expandClockEscapes(pattern)) : null;
}

export function clockPatternHasSeconds(pattern) {
    const time = GLib.DateTime.new_local(2001, 2, 3, 4, 5, 6);
    const text = formatClockPattern(time, pattern);
    return text !== null &&
        text !== formatClockPattern(time.add_seconds(1), pattern);
}
