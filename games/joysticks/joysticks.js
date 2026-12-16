/**
 * Joysticks — two square sticks on the talking-head dashboard.
 * Top stick: x eyes, y brows. Bottom stick: y mouth.
 * Each axis runs the servo's full min–max, and the servo direction is opposite the knob.
 * Eyes and brows return to center on release. The mouth returns to the top, which shuts it.
 * Both sticks can be held at once.
 */
class JoysticksGame {
    /**
     * @param {object} robot
     */
    constructor(robot) {
        this.robot = robot;
        /** @type {{ entry: { mix: Function }, mix: Function }[]} */
        this._savedMixes = [];
        this._axes = { eyes: 0, brows: 0, mouth: 1 };
        this._board = null;
        /** @type {JoystickPad[]} */
        this._pads = [];
    }

    start() {
        this.stop();
        this._axes.mouth = 1;
        this._installMixes();
        this._applyServos();
        this._mount();
        const agent = this.robot?.agentInterface;
        if (agent && typeof agent._clearPttOverlay === "function") {
            agent._clearPttOverlay();
        }
    }

    stop() {
        this._unmount();
        this._axes.eyes = 0;
        this._axes.brows = 0;
        this._axes.mouth = 0;
        this._restoreMixes();
    }

    _dashboardRoot() {
        return (
            this.robot?.dashboardContainer?.querySelector?.(".robot-dashboard--talking-head") ||
            document.querySelector(".robot-dashboard--talking-head")
        );
    }

    _servoByName(name) {
        const want = String(name || "").toLowerCase();
        const actuators = Array.isArray(this.robot?.actuators) ? this.robot.actuators : [];
        return actuators.find((a) => String(a?.name || "").toLowerCase() === want) || null;
    }

    /**
     * Knob up / right is positive. The servo sign is flipped so the face moves with the stick.
     * -1 is min microseconds, +1 is max. 0 is the servo home.
     * @param {object} servo
     * @param {number} norm -1..1
     */
    _usFor(servo, norm) {
        const n = -Math.max(-1, Math.min(1, Number(norm) || 0));
        const min = Number(servo.minMicroseconds);
        const max = Number(servo.maxMicroseconds);
        const home = Number(servo.homeMicroseconds);
        if (![min, max, home].every(Number.isFinite)) return NaN;
        return n >= 0 ? home + n * (max - home) : home + n * (home - min);
    }

    /** Face-tracking and mouth-audio mixes would overwrite the sticks, so replace them while playing. */
    _installMixes() {
        this._restoreMixes();
        const mixes = Array.isArray(this.robot?.actuatorMixes) ? this.robot.actuatorMixes : [];
        const bind = (servoName, axis) => {
            const servo = this._servoByName(servoName);
            if (!servo) return;
            const entry = mixes.find((m) => m?.servo === servo);
            if (!entry || typeof entry.mix !== "function") return;
            this._savedMixes.push({ entry, mix: entry.mix });
            entry.mix = () => this._usFor(servo, this._axes[axis]);
        };
        bind("eye yaw", "eyes");
        bind("eyebrows", "brows");
        bind("mouth", "mouth");
    }

    _restoreMixes() {
        for (const saved of this._savedMixes) {
            if (saved?.entry) saved.entry.mix = saved.mix;
        }
        this._savedMixes = [];
    }

    _applyServos() {
        const pairs = [
            ["eye yaw", "eyes"],
            ["eyebrows", "brows"],
            ["mouth", "mouth"]
        ];
        for (const [name, axis] of pairs) {
            const servo = this._servoByName(name);
            if (!servo || typeof servo.setMicroseconds !== "function") continue;
            const us = this._usFor(servo, this._axes[axis]);
            if (Number.isFinite(us)) servo.setMicroseconds(us);
        }
    }

    _mount() {
        const root = this._dashboardRoot();
        if (!root) return;
        root.classList.add("robot-dashboard--joysticks");

        const board = document.createElement("div");
        board.className = "joysticks-board";
        // A second finger must not become a scroll or pinch, or the other stick is cancelled.
        const blockGesture = (event) => event.preventDefault();
        board.addEventListener("touchstart", blockGesture, { passive: false });
        board.addEventListener("touchmove", blockGesture, { passive: false });

        const face = new JoystickPad({
            label: "Eyes and brows",
            onChange: ({ nx, ny }) => {
                this._axes.eyes = nx;
                this._axes.brows = ny;
                this._applyServos();
            }
        });
        const mouth = new JoystickPad({
            label: "Mouth",
            // Top of the pad is the shut mouth. Center would leave it half open.
            release: { nx: 0, ny: 1 },
            onChange: ({ ny }) => {
                this._axes.mouth = ny;
                this._applyServos();
            }
        });
        board.append(face.el, mouth.el);
        root.appendChild(board);
        this._board = board;
        this._pads = [face, mouth];
    }

    _unmount() {
        const root = this._dashboardRoot();
        if (root) root.classList.remove("robot-dashboard--joysticks");
        for (const pad of this._pads) pad.destroy();
        this._pads = [];
        if (this._board) {
            this._board.remove();
            this._board = null;
        }
    }
}

/** One stick. Its own pointer id so a second finger can drive the other stick. */
class JoystickPad {
    /**
     * @param {{ label: string, release?: { nx: number, ny: number }, onChange: (axes: { nx: number, ny: number }) => void }} config
     */
    constructor(config) {
        this._onChange = config.onChange;
        this._pointerId = null;
        this._releaseNx = Number(config.release?.nx) || 0;
        this._releaseNy = Number(config.release?.ny) || 0;
        this._nx = this._releaseNx;
        this._ny = this._releaseNy;
        this.el = this._build(config.label);
        this._set(this._releaseNx, this._releaseNy);
    }

    destroy() {
        this._resize?.disconnect();
        this._resize = null;
        this._pointerId = null;
        this._onChange = () => {};
    }

    _build(label) {
        const wrap = document.createElement("div");
        wrap.className = "joysticks-stick";

        const slot = document.createElement("div");
        slot.className = "joysticks-pad-slot";

        const pad = document.createElement("div");
        pad.className = "joysticks-pad";
        pad.setAttribute("role", "slider");
        pad.setAttribute("aria-label", label);
        pad.setAttribute("aria-valuemin", "-1");
        pad.setAttribute("aria-valuemax", "1");
        pad.setAttribute("aria-valuenow", "0");

        const knob = document.createElement("div");
        knob.className = "joysticks-knob";
        knob.setAttribute("aria-hidden", "true");
        pad.appendChild(knob);
        slot.appendChild(pad);

        wrap.append(slot);
        this._pad = pad;
        this._knob = knob;
        this._resize = new ResizeObserver(() => this._placeKnob());
        this._resize.observe(pad);

        pad.addEventListener("pointerdown", (event) => this._onPointerDown(event));
        pad.addEventListener("pointermove", (event) => this._onPointerMove(event));
        pad.addEventListener("pointerup", (event) => this._onPointerUp(event));
        pad.addEventListener("pointercancel", (event) => this._onPointerUp(event));
        pad.addEventListener("lostpointercapture", (event) => {
            if (event.pointerId !== this._pointerId) return;
            this._release();
        });
        pad.addEventListener("contextmenu", (event) => event.preventDefault());
        return wrap;
    }

    _knobRadius() {
        const size = this._knob?.offsetWidth || 0;
        return size > 0 ? size / 2 : 24;
    }

    /** Usable travel on each axis. The knob stays inside the square and each axis still reaches ±1. */
    _limits() {
        const rect = this._pad.getBoundingClientRect();
        const knob = this._knobRadius();
        return {
            maxX: Math.max(1, rect.width / 2 - knob),
            maxY: Math.max(1, rect.height / 2 - knob)
        };
    }

    _normFromEvent(event) {
        const rect = this._pad.getBoundingClientRect();
        const { maxX, maxY } = this._limits();
        const nx = (event.clientX - (rect.left + rect.width / 2)) / maxX;
        const ny = -(event.clientY - (rect.top + rect.height / 2)) / maxY;
        return {
            nx: Math.max(-1, Math.min(1, nx)),
            ny: Math.max(-1, Math.min(1, ny))
        };
    }

    _placeKnob() {
        const { maxX, maxY } = this._limits();
        const px = this._nx * maxX;
        const py = -this._ny * maxY;
        this._knob.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px))`;
        this._pad.setAttribute("aria-valuenow", this._ny.toFixed(2));
    }

    _set(nx, ny) {
        this._nx = nx;
        this._ny = ny;
        this._placeKnob();
        if (typeof this._onChange === "function") this._onChange({ nx, ny });
    }

    _onPointerDown(event) {
        if (this._pointerId != null) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        this._pointerId = event.pointerId;
        try {
            this._pad.setPointerCapture(event.pointerId);
        } catch (_) {
            /* capture can fail if the pointer already ended */
        }
        const { nx, ny } = this._normFromEvent(event);
        this._set(nx, ny);
    }

    _onPointerMove(event) {
        if (event.pointerId !== this._pointerId) return;
        event.preventDefault();
        const { nx, ny } = this._normFromEvent(event);
        this._set(nx, ny);
    }

    _onPointerUp(event) {
        if (event.pointerId !== this._pointerId) return;
        this._release();
    }

    /** Lift snaps this stick to its rest point. The other stick keeps its own finger. */
    _release() {
        const id = this._pointerId;
        this._pointerId = null;
        if (this._nx !== this._releaseNx || this._ny !== this._releaseNy) {
            this._set(this._releaseNx, this._releaseNy);
        }
        if (id != null) {
            try {
                this._pad.releasePointerCapture(id);
            } catch (_) {
                /* already released */
            }
        }
    }
}

window.JoysticksGame = JoysticksGame;
