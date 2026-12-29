// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

// The images of icons as pixbufs, for the code that reads their pixels: the
// folder icon's member masks and outline (taskbarAppFolderIcon.js) and the
// content bounds of "Normalize icon sizes" (taskbar/iconNormalizer.js).
// Shell only: it needs St and Shell.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

const FALLBACK_ICON_NAME = 'application-x-executable';

export function loadIconPixbuf(theme, gicon, size, colors) {
    const flags = St.IconLookupFlags.FORCE_SIZE;
    const lookups = [];
    if (gicon && !(gicon instanceof Gio.BytesIcon))
        lookups.push(() => theme.lookup_by_gicon_for_scale(gicon, size, 1, flags));
    lookups.push(() => theme.lookup_icon_for_scale(FALLBACK_ICON_NAME, size, 1, flags));
    for (const lookup of lookups) {
        try {
            const info = lookup();
            // load_icon() leaves symbolic icons black; St.Icon recolours them. Without
            // colours the pixbuf is only used for its alpha.
            const pixbuf = colors && info?.is_symbolic()
                ? info.load_symbolic(colors)[0]
                : info?.load_icon();
            if (pixbuf)
                return pixbuf;
        } catch {
            // Try the next source.
        }
    }
    return null;
}

export function loadBytesPixbuf(gicon, size) {
    try {
        const [stream] = gicon.load(size, null);
        return GdkPixbuf.Pixbuf.new_from_stream_at_scale(stream, size, size, true, null);
    } catch {
        return null;
    }
}

// The image of an icon at `size` pixels (its longer side), or null when it
// has none, without blocking: the theme lookup is in memory, the reading and
// decoding run in GIO's worker threads. An image already in memory (a
// pixbuf, a pixmap) is used at its own size. Rejects when loading fails or
// is cancelled.
export function loadIconPixbufAsync(theme, gicon, size, cancellable) {
    if (gicon instanceof Gio.EmblemedIcon)
        gicon = gicon.get_icon();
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
            // A pixmap (AppIndicator draws StatusNotifier pixmaps so). Its
            // own GLoadableIcon export gave scrambled pixels; the screenshot
            // code reads the texture in its real format.
            const texture = gicon.get_texture();
            if (!texture) {
                resolve(null);
                return;
            }
            Shell.Screenshot.composite_to_stream(texture, 0, 0, -1, -1, 1, null, 0, 0, 1,
                Gio.MemoryOutputStream.new_resizable(),
                (_source, result) => settle(() => Shell.Screenshot.composite_to_stream_finish(result)));
        } else if (gicon instanceof Gio.ThemedIcon || gicon instanceof Gio.FileIcon) {
            const info = theme.lookup_by_gicon_for_scale(gicon, size, 1, St.IconLookupFlags.FORCE_SIZE);
            if (!info)
                resolve(null);
            else
                info.load_icon_async(cancellable, (_info, result) => settle(() => info.load_icon_finish(result)));
        } else if (gicon instanceof Gio.LoadableIcon) {
            gicon.load_async(size, cancellable, (_icon, loaded) => {
                let stream;
                try {
                    [stream] = gicon.load_finish(loaded);
                } catch (error) {
                    reject(error);
                    return;
                }
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, size, size, true, cancellable,
                    (_stream, decoded) => settle(() => GdkPixbuf.Pixbuf.new_from_stream_finish(decoded)));
            });
        } else {
            resolve(null);
        }
    }).then(pixbuf => pixbuf ?? null);
}

// The alpha of every pixel, one byte each, rows without padding.
export function pixbufAlpha(pixbuf) {
    const width = pixbuf.get_width();
    const height = pixbuf.get_height();
    const channels = pixbuf.get_n_channels();
    const stride = pixbuf.get_rowstride();
    const pixels = pixbuf.get_pixels();
    const alpha = new Uint8Array(width * height);
    if (!pixbuf.get_has_alpha()) {
        alpha.fill(255);
        return alpha;
    }

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++)
            alpha[y * width + x] = pixels[y * stride + x * channels + 3];
    }
    return alpha;
}
