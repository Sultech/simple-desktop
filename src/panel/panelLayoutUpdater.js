// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

// Coalesce work until the next redraw. Cancellation uses the same queue
// that accepted the callback, including when a surface has been parked.
export class BeforeRedraw {
    constructor(run) {
        this._laters = null;
        this._id = 0;
        this._run = () => {
            this._laters = null;
            this._id = 0;
            run();
            return GLib.SOURCE_REMOVE;
        };
    }

    queue() {
        if (this._id)
            return;

        this._laters = global.compositor.get_laters();
        this._id = this._laters.add(Meta.LaterType.BEFORE_REDRAW, this._run);
    }

    cancel() {
        if (this._id)
            this._laters.remove(this._id);
        this._laters = null;
        this._id = 0;
    }
}

export class PanelLayoutUpdater {
    constructor(updateLayout) {
        this._updateLayout = updateLayout;
        this._updating = false;
        this._queuedId = 0;
    }

    get isUpdating() {
        return this._updating;
    }

    update() {
        if (!this._updateLayout)
            return;

        if (this._updating) {
            this.queue();
            return;
        }

        this._updating = true;
        this._updateLayout();
        this._updating = false;
    }

    queue() {
        if (this._queuedId || !this._updateLayout)
            return;

        const laters = global.compositor.get_laters();
        this._queuedId = laters.add(
            Meta.LaterType.BEFORE_REDRAW,
            () => {
                this._queuedId = 0;
                this.update();
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    destroy() {
        if (this._queuedId) {
            global.compositor.get_laters().remove(this._queuedId);
            this._queuedId = 0;
        }
        this._updating = false;
        this._updateLayout = null;
    }
}
