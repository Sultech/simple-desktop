// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

const liveOverrides = new WeakMap();

function liveOverride(prototype, methodName) {
    return liveOverrides.get(prototype)?.get(methodName);
}

// Shell can retain native vfunc wrappers after restoration. Keep the factory
// and its controller out of the wrapper's lexical environment. A restored
// wrapper forwards to the live override, unless it is already forwarding:
// a live override installed over this wrapper (another manager's, on the
// same method) calls it as its original, and forwarding again looped
// without end (AppDisplay._loadApps of appGridLayout.js and
// appGridPinnedApps.js).
function dispatchOverride(prototype, methodName, override, originalMethod) {
    let forwarding = false;
    return function (...args) {
        if (override.method)
            return override.method.apply(this, args);
        const live = forwarding ? null : liveOverride(prototype, methodName)?.method;
        if (!live)
            return originalMethod?.apply(this, args);
        forwarding = true;
        try {
            return live.apply(this, args);
        } finally {
            forwarding = false;
        }
    };
}

export class SafeInjectionManager extends InjectionManager {
    constructor() {
        super();
        this._overrides = new Map();
    }

    overrideMethod(prototype, methodName, createOverrideFunc) {
        const override = {method: null};
        super.overrideMethod(prototype, methodName, originalMethod => {
            override.method = createOverrideFunc(originalMethod);
            return dispatchOverride(prototype, methodName, override, originalMethod);
        });

        let protoOverrides = this._overrides.get(prototype);
        if (!protoOverrides) {
            protoOverrides = new Map();
            this._overrides.set(prototype, protoOverrides);
        }
        protoOverrides.set(methodName, override);

        let live = liveOverrides.get(prototype);
        if (!live) {
            live = new Map();
            liveOverrides.set(prototype, live);
        }
        live.set(methodName, override);
    }

    restoreMethod(prototype, methodName) {
        const protoOverrides = this._overrides.get(prototype);
        const override = protoOverrides?.get(methodName);
        if (override) {
            override.method = null;
            protoOverrides.delete(methodName);
            if (protoOverrides.size === 0)
                this._overrides.delete(prototype);

            const live = liveOverrides.get(prototype);
            if (live?.get(methodName) === override)
                live.delete(methodName);
        }
        super.restoreMethod(prototype, methodName);
    }
}
