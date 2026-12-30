// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import St from 'gi://St';

import {NormalizedIcon} from '../shared/iconNormalizer.js';

const SETTING_KEY = 'normalize-icon-sizes';

// "Normalize Icon Sizes" for the icons of a taskbar and of its overflow menu.
export class IconSizeNormalizer {
    constructor({settings, onScaleChanged}) {
        this._settings = settings;
        this._onScaleChanged = onScaleChanged;
        this._items = new Map();
        settings.connectObject(
            `changed::${SETTING_KEY}`, () => this._sync(),
            'changed::windows-xp-theme-enabled', () => this._sync(),
            this
        );
    }

    // The factor the image of the item's icon grows by.
    getScale(item, iconSize) {
        let icon = this._items.get(item);
        if (!icon) {
            icon = new NormalizedIcon(item._taskbarIcon, () => this._onScaleChanged(item));
            this._items.set(item, icon);
            item.connectObject('destroy', () => this._items.delete(item), this);
        }
        icon.scaleFor(iconSize);
        icon.setEnabled(this._enabled(), false);
        return icon.scale;
    }

    // An icon outside the taskbar, as in the overflow menu's list.
    normalize(icon, iconSize) {
        if (!this._enabled() || !(icon instanceof St.Icon))
            return;

        const normalized = new NormalizedIcon(icon, () => resize());
        const resize = () => {
            const pixels = iconSize * St.ThemeContext.get_for_stage(global.stage).scale_factor;
            icon.icon_size = Math.round(iconSize * normalized.scale);
            icon.set_size(pixels, pixels);
        };
        normalized.scaleFor(iconSize);
        normalized.setEnabled(true, false);
        resize();
    }

    destroy() {
        this._settings.disconnectObject(this);
        for (const [item, icon] of this._items) {
            item.disconnectObject(this);
            icon.destroy();
        }
        this._items.clear();
        this._onScaleChanged = null;
        this._settings = null;
    }

    _enabled() {
        return this._settings.get_boolean(SETTING_KEY) &&
            !this._settings.get_boolean('windows-xp-theme-enabled');
    }

    _sync() {
        const enabled = this._enabled();
        for (const icon of this._items.values())
            icon.setEnabled(enabled);
    }
}
