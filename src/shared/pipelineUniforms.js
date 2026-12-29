// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// The float uniforms of the effect pipelines (highlightEffectPaint.js,
// styleEffectPaint.js, gradientPaint.js), set before each paint. A pipeline
// copied from a template has the uniform locations of its template, so each
// name is looked up once per template instead of in every paint.
const locations = new WeakMap();

// values: arrays of floats by uniform name.
export function setUniforms(pipeline, values, template = pipeline) {
    let names = locations.get(template);
    if (!names) {
        names = new Map();
        locations.set(template, names);
    }
    for (const name in values) {
        const value = values[name];
        let location = names.get(name);
        if (location === undefined) {
            location = template.get_uniform_location(name);
            names.set(name, location);
        }
        pipeline.set_uniform_float(location, value.length, 1, value);
    }
}
