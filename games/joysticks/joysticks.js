/**
 * Joysticks — two sticks on the talking-head dashboard.
 * Top stick: x eyes, y brows. Bottom stick: y mouth.
 * Releasing a finger returns that stick to center. Both sticks can be held at once.
 */
class JoysticksGame {
    /**
     * @param {object} robot
     */
    constructor(robot) {
        this.robot = robot;
        /** @type {{ entry: { mix: Function }, mix: Function }[]} */
        this._savedMixes = [];
        this._axes = { eyes: 0, brows: 0, mouth: 0 };
        this._board = null;
        /** @type {JoystickPad[]} */
        this._pads = [];
    }

    start() {
        this.stop();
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
     * Center is the servo home. Positive is toward max, negative toward min.
     * @param {object} servo
     * @param {number} norm -1..1
     */
    _usFor(servo, norm) {
        const n = Math.max(-1, Math.min(1, Number(norm) || 0));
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
            hint: "x eyes · y brows",
            onChange: ({ nx, ny }) => {
                this._axes.eyes = nx;
                this._axes.brows = ny;
                this._applyServos();
            }
        });
        const mouth = new JoystickPad({
            label: "Mouth",
            hint: "y mouth",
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
     * @param {{ label: string, hint: string, onChange: (axes: { nx: number, ny: number }) => void }} config
     */
    constructor(config) {
        this._onChange = config.onChange;
        this._pointerId = null;
        this._nx = 0;
        this._ny = 0;
        this.el = this._build(config.label, config.hint);
    }

    destroy() {
        this._pointerId = null;
        this._onChange = () => {};
    }

    _build(label, hint) {
        const wrap = document.createElement("div");
        wrap.className = "joysticks-stick";

        const title = document.createElement("p");
        title.className = "joysticks-stick-label";
        title.textContent = label;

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

        const note = document.createElement("p");
        note.className = "joysticks-stick-hint";
        note.textContent = hint;

        wrap.append(title, slot, note);
        this._pad = pad;
        this._knob = knob;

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

    _normFromEvent(event) {
        const rect = this._pad.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const max = Math.max(1, Math.min(rect.width, rect.height) / 2 - this._knobRadius());
        let nx = (event.clientX - cx) / max;
        let ny = -(event.clientY - cy) / max;
        const len = Math.hypot(nx, ny);
        if (len > 1) {
            nx /= len;
            ny /= len;
        }
        return { nx, ny };
    }

    _placeKnob() {
        const rect = this._pad.getBoundingClientRect();
        const max = Math.max(0, Math.min(rect.width, rect.height) / 2 - this._knobRadius());
        const px = this._nx * max;
        const py = -this._ny * max;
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

    /** Lift snaps this stick home. The other stick keeps its own finger. */
    _release() {
        const id = this._pointerId;
        this._pointerId = null;
        if (this._nx !== 0 || this._ny !== 0) this._set(0, 0);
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
