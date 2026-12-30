// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// Draws an icon whose image has transparent margins larger, so the longer
// side of what it shows fills the icon size. Only the picture grows: the
// St.Icon keeps its size and place and its child (the image) is transformed.
// The owner loads the image `scale` times as large so it stays sharp.

import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';

// Alpha (of 255) a pixel needs to count as content; soft shadows and
// anti-aliasing stay margin.
const ALPHA_THRESHOLD = 40;
const MAX_SCALE = 2;
const CACHE_LIMIT = 256;
const MIN_MEASURE_SIZE = 16;
const MAX_MEASURE_SIZE = 256;
// An icon that changes its image (an animated or blinking tray icon) is sized
// by all the images it showed within this time, so it does not jump.
const FRAME_WINDOW_MS = 3000;

let measures = null;

// Resolves to the image of gicon without blocking, or null when it has none.
function loadPixbuf(theme, gicon, size, scaleFactor, cancellable) {
    if (gicon instanceof Gio.EmblemedIcon)
        gicon = gicon.get_icon();
    const pixels = size * scaleFactor;
    return new Promise((resolve, reject) => {
        const settle = finish => {
            try {
                resolve(finish());
            } catch (error) {
                reject(error);
            }
        };
        if (gicon instanceof GdkPixbuf.Pixbuf) {
            resolve(gicon);
        } else if (gicon instanceof St.ImageContent) {
            // A pixmap (tray icons): read back from its texture.
            const texture = gicon.get_texture();
            if (!texture) {
                resolve(null);
                return;
            }
            Shell.Screenshot.composite_to_stream(texture, 0, 0, -1, -1, 1, null, 0, 0, 1,
                Gio.MemoryOutputStream.new_resizable(),
                (_source, result) => settle(() => Shell.Screenshot.composite_to_stream_finish(result)));
        } else if (gicon instanceof Gio.ThemedIcon || gicon instanceof Gio.FileIcon) {
            // St looks the image up by its logical size and the scale factor,
            // and a theme can hold different images for the same pixels.
            const info = theme.lookup_by_gicon_for_scale(
                gicon, size, scaleFactor, St.IconLookupFlags.FORCE_SIZE);
            if (!info)
                resolve(null);
            else
                info.load_icon_async(cancellable, (_info, result) => settle(() => info.load_icon_finish(result)));
        } else if (gicon instanceof Gio.LoadableIcon) {
            gicon.load_async(pixels, cancellable, (_icon, loaded) => {
                let stream;
                try {
                    [stream] = gicon.load_finish(loaded);
                } catch (error) {
                    reject(error);
                    return;
                }
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, pixels, pixels, true, cancellable,
                    (_stream, decoded) => settle(() => GdkPixbuf.Pixbuf.new_from_stream_finish(decoded)));
            });
        } else {
            resolve(null);
        }
    });
}

// The bounds of the visible pixels as fractions of the square the image is
// drawn in (its longer side, the image in the middle), null when nothing shows.
function measureContent(pixbuf) {
    const width = pixbuf.get_width();
    const height = pixbuf.get_height();
    const channels = pixbuf.get_n_channels();
    const stride = pixbuf.get_rowstride();
    if (!pixbuf.get_has_alpha())
        return null;

    const pixels = pixbuf.get_pixels();
    let left = width;
    let top = height;
    let right = 0;
    let bottom = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (pixels[y * stride + x * channels + 3] < ALPHA_THRESHOLD)
                continue;

            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x + 1);
            bottom = Math.max(bottom, y + 1);
        }
    }
    if (right === 0)
        return null;

    const side = Math.max(width, height);
    return {
        left: (left + (side - width) / 2) / side,
        top: (top + (side - height) / 2) / side,
        right: (right + (side - width) / 2) / side,
        bottom: (bottom + (side - height) / 2) / side,
    };
}

function unionBounds(first, second) {
    if (!first)
        return second;

    return {
        left: Math.min(first.left, second.left),
        top: Math.min(first.top, second.top),
        right: Math.max(first.right, second.right),
        bottom: Math.max(first.bottom, second.bottom),
    };
}

// The measured images: their content bounds, null for an image that shows
// nothing or cannot be read. Images with a name (themed, file and serializable icons)
// are kept by name and size, the most recent CACHE_LIMIT of them; images
// without one (pixmaps of tray icons) as long as their icon object lives.
class IconMeasures {
    constructor() {
        this._named = new Map();
        this._unnamed = new WeakMap();
        this._pending = new Map();
        this._theme = null;
        this._cancellable = new Gio.Cancellable();
        this._listeners = new Set();
        St.TextureCache.get_default().connectObject('icon-theme-changed', () => this._themeChanged(), this);
    }

    // Calls back with the bounds of the image of gicon at size: at
    // once when it was measured, else once it is.
    measure(gicon, size, scaleFactor, callback) {
        const name = gicon.to_string();
        const sizeKey = `${size}@${scaleFactor}`;
        const known = this._lookup(gicon, name, sizeKey);
        if (known !== undefined) {
            callback(known);
            return;
        }

        const key = name !== null ? `${sizeKey} ${name}` : null;
        const pending = key !== null ? this._pending.get(key) : null;
        if (pending) {
            pending.push(callback);
            return;
        }

        const callbacks = [callback];
        if (key !== null)
            this._pending.set(key, callbacks);
        this._theme ??= new St.IconTheme();
        const cancellable = this._cancellable;
        loadPixbuf(this._theme, gicon, size, scaleFactor, cancellable).then(pixbuf => pixbuf
            ? measureContent(pixbuf)
            : null
        ).catch(error => {
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`Simple Taskbar: cannot measure icon ${name ?? gicon}: ${error.message}`);
            return null;
        }).then(bounds => {
            if (cancellable.is_cancelled())
                return;
            if (key !== null)
                this._pending.delete(key);
            this._store(gicon, name, sizeKey, bounds);
            for (const pendingCallback of callbacks)
                pendingCallback(bounds);
        });
    }

    // Icons that measure again after an icon theme change.
    addListener(listener) {
        this._listeners.add(listener);
    }

    removeListener(listener) {
        this._listeners.delete(listener);
    }

    destroy() {
        St.TextureCache.get_default().disconnectObject(this);
        this._cancellable.cancel();
        this._named.clear();
        this._pending.clear();
        this._listeners.clear();
        this._unnamed = null;
        this._theme = null;
    }

    _lookup(gicon, name, sizeKey) {
        if (name === null)
            return this._unnamed.get(gicon)?.get(sizeKey);

        const key = `${sizeKey} ${name}`;
        if (!this._named.has(key))
            return undefined;

        // Most recently used last.
        const bounds = this._named.get(key);
        this._named.delete(key);
        this._named.set(key, bounds);
        return bounds;
    }

    _store(gicon, name, sizeKey, bounds) {
        if (name === null) {
            let sizes = this._unnamed.get(gicon);
            if (!sizes)
                this._unnamed.set(gicon, sizes = new Map());
            sizes.set(sizeKey, bounds);
            return;
        }

        this._named.set(`${sizeKey} ${name}`, bounds);
        if (this._named.size > CACHE_LIMIT)
            this._named.delete(this._named.keys().next().value);
    }

    _themeChanged() {
        this._cancellable.cancel();
        this._cancellable = new Gio.Cancellable();
        this._named.clear();
        this._pending.clear();
        this._unnamed = new WeakMap();
        this._theme = null;
        for (const listener of [...this._listeners])
            listener();
    }
}

function iconMeasures() {
    measures ??= new IconMeasures();
    return measures;
}

// Drops every measured image and stops the loads under way (disable()).
export function releaseIconMeasures() {
    measures?.destroy();
    measures = null;
}

// The normalization of one St.Icon. The owner sets the size the icon is
// drawn at (scaleFor) and loads the image `scale` times as large; when the
// scale changes, onScaleChanged asks it to load it again.
export class NormalizedIcon {
    constructor(icon, onScaleChanged) {
        this._icon = icon;
        this._onScaleChanged = onScaleChanged;
        this._enabled = false;
        this._size = 0;
        this._generation = 0;
        // The images seen lately: key -> {bounds, time}.
        this._seen = new Map();
        this._fit = null;
        this._transformed = false;
        this._quiet = false;
        this._pruneId = 0;
        this._themeListener = () => this._reset();
        icon.connectObject('destroy', () => this.destroy(), this);
    }

    get scale() {
        return this._fit?.scale ?? 1;
    }

    // The factor the image of the icon drawn at size grows by; measures the
    // icon at that size when it was not.
    scaleFor(size) {
        if (size !== this._size) {
            this._size = size;
            this._quiet = true;
            try {
                this._reset();
            } finally {
                this._quiet = false;
            }
        }
        return this.scale;
    }

    // notify: call onScaleChanged when the scale changes at once (a known
    // image); off where the caller reads the scale right after.
    setEnabled(enabled, notify = true) {
        if (!this._icon || enabled === this._enabled)
            return;

        this._enabled = enabled;
        if (enabled) {
            this._icon.connectObject(
                'notify::gicon', () => this._measure(),
                'notify::allocation', () => this._applyTransform(),
                this
            );
            iconMeasures().addListener(this._themeListener);
        } else {
            this._icon.disconnectObject(this);
            this._icon.connectObject('destroy', () => this.destroy(), this);
            measures?.removeListener(this._themeListener);
        }
        this._quiet = !notify;
        try {
            this._reset();
        } finally {
            this._quiet = false;
        }
    }

    destroy() {
        if (!this._icon)
            return;

        this._clearPrune();
        measures?.removeListener(this._themeListener);
        this._icon.disconnectObject(this);
        if (this._transformed)
            this._icon.set_child_transform(null);
        this._icon = null;
        this._onScaleChanged = null;
        this._seen.clear();
        this._fit = null;
    }

    _reset() {
        this._generation++;
        this._seen.clear();
        this._clearPrune();
        if (this._enabled)
            this._measure();
        else
            this._setFit(null);
    }

    // The logical size the image is measured at.
    _measureSize() {
        const size = this._size || this._icon.icon_size;
        return Math.max(MIN_MEASURE_SIZE, Math.min(MAX_MEASURE_SIZE, Math.round(size)));
    }

    _measure() {
        const gicon = this._icon?.gicon;
        if (!gicon) {
            this._seen.clear();
            this._setFit(null);
            return;
        }

        const generation = this._generation;
        const size = this._measureSize();
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        iconMeasures().measure(gicon, size, scaleFactor, bounds => {
            if (this._icon && generation === this._generation && this._enabled)
                this._addImage(gicon, bounds, size * scaleFactor);
        });
    }

    // A blank frame (no bounds) keeps the size of the frames around it.
    _addImage(gicon, bounds, pixels) {
        if (!bounds) {
            if (!this._seen.size)
                this._setFit(null);
            return;
        }

        const now = GLib.get_monotonic_time() / 1000;
        this._seen.set(gicon.to_string() ?? gicon, {bounds, time: now});
        this._prune(now, pixels);
        this._fitSeen(pixels);
    }

    _prune(now, pixels) {
        let latest = null;
        for (const [key, image] of this._seen) {
            if (!latest || image.time >= this._seen.get(latest).time)
                latest = key;
        }
        for (const [key, image] of this._seen) {
            if (key !== latest && now - image.time > FRAME_WINDOW_MS)
                this._seen.delete(key);
        }
        this._clearPrune();
        if (this._seen.size > 1) {
            this._pruneId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_WINDOW_MS, () => {
                this._pruneId = 0;
                this._prune(GLib.get_monotonic_time() / 1000, pixels);
                this._fitSeen(pixels);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _clearPrune() {
        if (this._pruneId)
            GLib.Source.remove(this._pruneId);
        this._pruneId = 0;
    }

    // The scale makes the image a whole number of pixels, so it maps onto the
    // screen pixel for pixel; rounding down keeps the content in the icon.
    // A growth of less than a pixel keeps the icon as it is.
    _fitSeen(pixels) {
        let bounds = null;
        for (const image of this._seen.values())
            bounds = unionBounds(bounds, image.bounds);
        let fit = null;
        if (bounds) {
            const extent = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top);
            const scale = Math.floor(Math.min(MAX_SCALE, 1 / extent) * pixels) / pixels;
            if (scale > 1) {
                fit = {
                    scale,
                    x: (bounds.left + bounds.right) / 2,
                    y: (bounds.top + bounds.bottom) / 2,
                };
            }
        }
        this._setFit(fit);
    }

    _setFit(fit) {
        const before = this.scale;
        this._fit = fit;
        this._applyTransform();
        if (this.scale !== before && !this._quiet)
            this._onScaleChanged?.();
    }

    // The image fills the content box of the icon as St draws it: a square
    // of the shorter side in its middle.
    _applyTransform() {
        const icon = this._icon;
        if (!icon)
            return;

        if (!this._fit) {
            if (this._transformed)
                icon.set_child_transform(null);
            this._transformed = false;
            return;
        }
        // The box of the last layout, also while the next one is queued: that
        // one signals notify::allocation only when it changes the box. An
        // icon never laid out has none yet and gets the signal.
        const [width, height] = icon.allocation.get_size();
        if (!(width > 0 && height > 0))
            return;

        let box = new Clutter.ActorBox({x1: 0, y1: 0, x2: width, y2: height});
        box = icon.peek_theme_node()?.get_content_box(box) ?? box;
        const side = Math.min(box.get_width(), box.get_height());
        const {scale} = this._fit;
        const offset = (start, length, middle) => {
            const origin = start + (length - side) / 2;
            return Math.round(origin + side / 2 - scale * middle * side) - scale * origin;
        };
        const matrix = new Graphene.Matrix().init_scale(scale, scale, 1);
        matrix.translate(new Graphene.Point3D({
            x: offset(box.x1, box.get_width(), this._fit.x),
            y: offset(box.y1, box.get_height(), this._fit.y),
            z: 0,
        }));
        icon.set_child_transform(matrix);
        this._transformed = true;
    }
}
