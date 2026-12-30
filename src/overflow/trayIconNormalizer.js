// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import St from 'gi://St';

import {NormalizedIcon} from '../shared/iconNormalizer.js';

const DEFAULT_ICON_SIZE = 16;

// An icon of AppIndicator: it loads its image at its own size and sets that
// size again when it reloads the image.
function isAppIndicatorIcon(icon) {
    return typeof icon._iconSize === 'number' && typeof icon._invalidateIcon === 'function';
}

function iconsOf(actor) {
    return actor instanceof St.Icon ? [actor] : actor.get_children().flatMap(iconsOf);
}

// The width or height an icon has fixed, -1 for none.
function fixedSize(icon, dimension) {
    return icon[`natural_${dimension}_set`] ? icon[`natural_${dimension}`] : -1;
}

// "Normalize Icon Sizes" for one indicator in the tray icon arrow menu: the
// image is loaded larger and drawn in the size the icon had. Legacy tray
// icons are windows, not images, so they keep their look.
export class TrayIconNormalizer {
    constructor(indicator) {
        this._indicator = indicator;
        this._icons = new Map();
    }

    setEnabled(enabled) {
        if (enabled) {
            for (const icon of iconsOf(this._indicator)) {
                if (!this._icons.has(icon))
                    this._track(icon);
            }
            return;
        }

        for (const [icon, original] of this._icons) {
            icon.disconnectObject(this);
            original.normalized.destroy();
            if (original.resized)
                this._resize(icon, original.iconSize, original.width, original.height);
        }
        this._icons.clear();
    }

    destroy() {
        this.setEnabled(false);
        this._indicator = null;
    }

    _track(icon) {
        const original = {
            iconSize: isAppIndicatorIcon(icon) ? icon._iconSize : icon.icon_size,
            width: fixedSize(icon, 'width'),
            height: fixedSize(icon, 'height'),
            resized: false,
        };
        original.normalized = new NormalizedIcon(icon, () => this._sizeIcon(icon));
        this._icons.set(icon, original);
        icon.connectObject(
            'notify::icon-size', () => this._sizeIcon(icon),
            'destroy', () => this._icons.delete(icon),
            this
        );
        this._sizeIcon(icon);
        original.normalized.setEnabled(true);
    }

    // The size the icon is drawn at: its own, or the one of its style.
    _drawnSize(icon, original) {
        if (original.iconSize > 0)
            return original.iconSize;

        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const [found, length] = icon.peek_theme_node()?.lookup_length('icon-size', false) ?? [];
        return found ? length / scaleFactor : DEFAULT_ICON_SIZE;
    }

    _sizeIcon(icon) {
        const original = this._icons.get(icon);
        const size = this._drawnSize(icon, original);
        const scale = original.normalized.scaleFor(size);
        if (scale === 1) {
            if (original.resized) {
                original.resized = false;
                this._resize(icon, original.iconSize, original.width, original.height);
            }
            return;
        }

        const pixels = size * St.ThemeContext.get_for_stage(global.stage).scale_factor;
        original.resized = true;
        this._resize(icon, Math.ceil(size * scale), pixels, pixels);
    }

    _resize(icon, iconSize, width, height) {
        const appIndicator = isAppIndicatorIcon(icon);
        if ((appIndicator ? icon._iconSize : icon.icon_size) === iconSize &&
            icon.icon_size === iconSize &&
            fixedSize(icon, 'width') === width && fixedSize(icon, 'height') === height)
            return;

        if (appIndicator)
            icon._iconSize = iconSize;
        icon.width = width;
        icon.height = height;
        icon.set_icon_size(iconSize);
        if (appIndicator)
            icon._invalidateIcon();
    }
}
