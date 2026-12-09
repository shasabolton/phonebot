//check network conection to robot

class App {
    constructor() {
        this.robot = null;
        this.robotGuiMount = null;
        this.dashboardMount = null;
        this.robotListEl = null;
        this.robotsData = null;
        this.titleEl = null;
        this.transmitters = ["none", "wifi", "bluetooth"];
        this.transmitterListEl = null;
        this.transmitterGuiMount = null;
        this.transmitterInstance = null;
        this.runToggle = null;
        this._runToggleBusy = false;
        this.loopIntervalId = null;
        this.actionTick = 0;
        this._settingsStack = [];
        this._settingsOpen = false;
        this._settingsPages = null;
        this._applyingUrl = false;
        /** Replaced on each URL restore so a stale async restore can tell it was superseded. */
        this._urlRestoreToken = null;
        this._refreshDeviceFilterFromUrl();
        this.buildGUI();
    }

    /** Stable query value for a name or id (`talking head` → `talking-head`, `madameZora` → `madame-zora`). */
    urlSlug(name) {
        return String(name || "")
            .trim()
            .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");
    }

    findRobotIndexByParam(param) {
        const robots = this.robotsData?.robots;
        if (!robots?.length || param == null) return -1;
        const raw = String(param).trim();
        if (!raw) return -1;
        if (/^\d+$/.test(raw)) {
            const idx = Number(raw);
            return idx >= 0 && idx < robots.length ? idx : -1;
        }
        const wantSlug = this.urlSlug(raw);
        const wantName = raw.toLowerCase();
        for (let i = 0; i < robots.length; i++) {
            const name = String(robots[i]?.name || "");
            if (name.toLowerCase() === wantName) return i;
            if (this.urlSlug(name) === wantSlug) return i;
        }
        return -1;
    }

    _robotUsesCharacters() {
        return !!this.robot?.config?.characters && typeof window.PhonebotCharacters === "function";
    }

    /** Character matching ?character= by id or name slug (`madame-zora`); renamed characters' old ids still work. */
    findCharacterByParam(param) {
        const want = this.urlSlug(window.PhonebotCharacters?.currentId?.(param) ?? param);
        if (!want || typeof window.PhonebotCharacters !== "function") return null;
        const list = window.PhonebotCharacters.list();
        return (
            list.find((c) => this.urlSlug(c.id) === want) ||
            list.find((c) => this.urlSlug(c.name) === want) ||
            null
        );
    }

    /**
     * ?game= value for a dashboard catalog entry: built-in game ids and the character's game
     * folder names (`parrot`, `fortune-teller`).
     */
    gameUrlValue(entry) {
        const id = String(entry?.id || "");
        return this.urlSlug(id.slice(id.indexOf(":") + 1));
    }

    /** Dashboard game matching ?game= by URL value or label slug. */
    findGameByParam(param) {
        const want = this.urlSlug(param);
        const games = this.robot?.getDashboardGames?.() || [];
        if (!want) return null;
        return (
            games.find((g) => this.gameUrlValue(g) === want) ||
            games.find((g) => this.urlSlug(g.label) === want) ||
            null
        );
    }

    _currentGameUrlValue() {
        const id = this.robot?.dashboardGameId?.() || "";
        if (!id) return "";
        const entry = this.robot.getGameCatalog().find((g) => g.id === id);
        return this.gameUrlValue(entry || { id });
    }

    readUrlSelection() {
        const params = new URLSearchParams(window.location.search);
        const read = (name) => {
            const value = params.get(name);
            return value != null && String(value).trim() ? String(value).trim() : null;
        };
        return {
            robot: read("robot"),
            character: read("character"),
            game: read("game"),
            device: read("device")
        };
    }

    /** Physical robot id from ?device= (robot-… hex MAC), or null for all devices. */
    getDeviceFilter() {
        return this.deviceFilter || null;
    }

    _refreshDeviceFilterFromUrl() {
        const { device } = this.readUrlSelection();
        this.deviceFilter =
            typeof PhonebotDeviceFilter !== "undefined"
                ? PhonebotDeviceFilter.fromParam(device)
                : null;
    }

    _getTransmitterOptions() {
        return { deviceFilter: this.getDeviceFilter() };
    }

    _applyDeviceFilterToTransmitter() {
        const filter = this.getDeviceFilter();
        const tx = this.transmitterInstance;
        if (!tx || typeof tx.setDeviceFilter !== "function") return;
        tx.setDeviceFilter(filter);
    }

    /** Writes `robot`, `character`, `game` (in that order, after any other params). */
    syncUrlParams() {
        if (this._applyingUrl || this._urlRestoreToken) return;
        const url = new URL(window.location.href);
        const params = url.searchParams;
        for (const key of ["mode", "robot", "character", "game"]) params.delete(key);
        if (this.robot?.name) {
            params.set("robot", this.urlSlug(this.robot.name));
            const character = this._robotUsesCharacters()
                ? window.PhonebotCharacters.activeCharacter()
                : null;
            if (character) params.set("character", this.urlSlug(character.id));
            const game = this._currentGameUrlValue();
            if (game) params.set("game", game);
        }
        const next = `${url.pathname}${url.search}${url.hash}`;
        const cur = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (next !== cur) {
            history.replaceState(null, "", next);
        }
    }

    applyUrlSelection() {
        if (!this.robotsData?.robots?.length || !this.robotListEl) return;
        if (this._applyingUrl) return;
        this._applyingUrl = true;
        const selection = this.readUrlSelection();
        let restore = false;
        try {
            this._refreshDeviceFilterFromUrl();
            if (!selection.robot) {
                if (this.robotListEl.value !== "") {
                    this.robotListEl.value = "";
                    this.setRobot(null, { skipUrlSync: true });
                }
                return;
            }
            const idx = this.findRobotIndexByParam(selection.robot);
            if (idx < 0) {
                console.warn("URL robot not found:", selection.robot);
                return;
            }
            const config = this.robotsData.robots[idx];
            const sameRobot =
                this.robot &&
                this.urlSlug(this.robot.name) === this.urlSlug(config?.name);
            if (!sameRobot) {
                this.robotListEl.value = String(idx);
                this.setRobot(config, { skipUrlSync: true });
            }
            this._applyDeviceFilterToTransmitter();
            restore = true;
        } finally {
            this._applyingUrl = false;
        }
        if (restore) void this._restoreUrlCharacterAndGame(selection);
    }

    /** Character first: it decides which games the dashboard (and ?game=) may pick. */
    async _restoreUrlCharacterAndGame({ character: characterParam, game: gameParam }) {
        const token = {};
        this._urlRestoreToken = token;
        const robot = this.robot;
        const stale = () => token !== this._urlRestoreToken || robot !== this.robot;
        try {
            if (characterParam && this._robotUsesCharacters()) {
                await window.PhonebotCharacters.loadBuiltins();
                if (stale()) return;
                const character = this.findCharacterByParam(characterParam);
                if (!character) console.warn("URL character not found:", characterParam);
                else if (character.id !== window.PhonebotCharacters.activeId()) {
                    window.PhonebotCharacters.setActive(character.id);
                }
            }
            if (gameParam && robot) {
                await robot.gamesIndexReady;
                if (stale()) return;
                const game = this.findGameByParam(gameParam);
                if (!game) console.warn("URL game not found:", gameParam);
                else if (game.id !== robot.dashboardGameId()) await robot.selectGame(game.id);
            }
        } catch (err) {
            console.error("URL character/game restore failed:", err);
        } finally {
            if (token === this._urlRestoreToken) {
                this._urlRestoreToken = null;
                this.syncUrlParams();
            }
        }
    }

    setRobot(robotConfig, options = {}) {
        if (!this.robotGuiMount || !this.dashboardMount) return;
        if (this.robot && typeof this.robot.destroy === 'function') {
            this.robot.destroy();
        }
        this.robotGuiMount.innerHTML = '';
        this.dashboardMount.innerHTML = '';
        if (!robotConfig) {
            this.robot = null;
            this.robotGuiMount.style.display = 'none';
            this._renderEmptyDashboard();
            this.updateStartButtonState();
            this.updateTitle();
            this._refreshSettingsMenu();
            if (!options.skipUrlSync) this.syncUrlParams();
            return;
        }
        this.robotGuiMount.style.display = '';
        this.robot = new Robot(this.robotGuiMount, robotConfig, {
            dashboardContainer: this.dashboardMount,
            onModeChange: () => {
                if (!this._applyingUrl) this.syncUrlParams();
            },
            onRequestStart: () => this.requestStartFromFlow(),
            onStartFlowAction: (action, step) => this.handleStartFlowAction(action, step),
            startFlowShouldSkipStep: (step) => this.startFlowShouldSkipStep(step),
            resolveStartFlowStepText: (step) => this.resolveStartFlowStepText(step)
        });
        this.updateStartButtonState();
        this.updateTitle();
        this._refreshSettingsMenu();
        if (!options.skipUrlSync) this.syncUrlParams();
    }

    /** Used by robot start-flow overlays after the user confirms setup steps. */
    async requestStartFromFlow() {
        if (this.isRunLoopActive()) return;
        await this.onStart();
    }

    getTransmitterKind() {
        return String(this.transmitterListEl?.value || "").trim();
    }

    isTransmitterReady() {
        const tx = this.transmitterInstance;
        return !!(tx && typeof tx.isReady === "function" && tx.isReady());
    }

    isWifiConnected() {
        return this.getTransmitterKind() === "wifi" && this.isTransmitterReady();
    }

    isBluetoothConnected() {
        return this.getTransmitterKind() === "bluetooth" && this.isTransmitterReady();
    }

    /** True when WiFi or Bluetooth is the active, ready link. */
    isRadioTransmitterReady() {
        return this.isWifiConnected() || this.isBluetoothConnected();
    }

    hasWebBluetooth() {
        return !!(
            typeof navigator !== "undefined" &&
            navigator.bluetooth &&
            typeof window !== "undefined" &&
            window.isSecureContext
        );
    }

    startFlowShouldSkipStep(step) {
        const raw = step?.skipWhen;
        const names = Array.isArray(raw)
            ? raw.map((s) => String(s || "").trim()).filter(Boolean)
            : String(raw || "")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
        if (!names.length) return false;
        return names.some((name) => this._startFlowSkipCondition(name));
    }

    _startFlowSkipCondition(name) {
        if (name === "radioReady") return this.isRadioTransmitterReady();
        if (name === "notRadioReady") return !this.isRadioTransmitterReady();
        if (name === "noWebBluetooth") return !this.hasWebBluetooth();
        if (name === "hasWebBluetooth") return this.hasWebBluetooth();
        return false;
    }

    resolveStartFlowStepText(step) {
        if (String(step?.action || "").trim() !== "wifiApConnect") return null;
        const pass = "12345678";
        const filter = this.getDeviceFilter();
        if (filter?.apSsid) {
            return (
                "Open your phone's WiFi settings and connect to " +
                filter.apSsid +
                " (password " +
                pass +
                "). Return here when connected."
            );
        }
        return (
            "Open your phone's WiFi settings and connect to the robot's network " +
            "(name starts with Robot-, password " +
            pass +
            "). Return here when connected."
        );
    }

    selectTransmitter(kind) {
        if (!this.transmitterListEl) return;
        const want = String(kind || "").trim();
        if (!want) return;
        if (this.transmitterListEl.value !== want) {
            this.transmitterListEl.value = want;
            this.onTransmitterSelect();
        } else if (!this.transmitterInstance) {
            this.onTransmitterSelect();
        }
    }

    async handleStartFlowAction(action) {
        if (action === "bluetoothPair") {
            return this.pairBluetoothFromStartFlow();
        }
        if (action === "wifiApConnect") {
            return this.connectWifiApFromStartFlow();
        }
        if (action === "unlockAudio") {
            this.unlockAudioFromStartFlow();
            return true;
        }
        return true;
    }

    /** Runs inside the start-flow tap so lean-in turns and replies can use audio without another tap. */
    unlockAudioFromStartFlow() {
        try {
            window.TelnyxStreamTurn?.unlock?.();
        } catch (err) {
            console.warn("Microphone audio unlock failed:", err);
        }
        try {
            this.robot?.getProcessingByType?.("audioPlayer")?.unlock?.();
        } catch (err) {
            console.warn("Playback audio unlock failed:", err);
        }
    }

    _showStartFlowBrowserSwitch(message) {
        if (this.robot && typeof this.robot.showStartFlowBrowserSwitch === "function") {
            this.robot.showStartFlowBrowserSwitch(message);
        }
    }

    /** Pair via Web Bluetooth picker only — does not open the transmitter settings menu. */
    async pairBluetoothFromStartFlow() {
        if (this.isRadioTransmitterReady()) return true;

        if (!this.hasWebBluetooth()) {
            this._showStartFlowBrowserSwitch(
                "Web Bluetooth is not available in this browser."
            );
            return false;
        }

        this.selectTransmitter("bluetooth");
        const tx = this.transmitterInstance;
        if (!tx || typeof tx.connect !== "function") {
            this._showStartFlowBrowserSwitch(
                "Web Bluetooth is not available in this browser."
            );
            return false;
        }

        try {
            await tx.connect();
        } catch (err) {
            console.error("Bluetooth pair from start flow failed:", err);
        }
        this.updateStartButtonState();
        if (this.isBluetoothConnected()) return true;

        if (typeof tx.isLinked === "function" && tx.isLinked()) {
            if (this.robot && typeof this.robot.setStartFlowFeedback === "function") {
                this.robot.setStartFlowFeedback(
                    "Robot firmware is out of date or could not be verified. Switch the transmitter to WiFi (station mode) to update firmware, then pair again."
                );
            }
            return false;
        }

        // Cancel, robot off, or a GATT error: stay on the pair step.
        // The change-browser panel is only for browsers that cannot open the picker.
        return false;
    }

    /**
     * SoftAP provisioning: user joins Robot-… in system WiFi settings,
     * then we probe http://192.168.4.1 (control requires station WiFi later).
     */
    async connectWifiApFromStartFlow() {
        if (this.isRadioTransmitterReady()) return true;
        this.selectTransmitter("wifi");
        const tx = this.transmitterInstance;
        if (!tx || typeof tx.detectMode !== "function") return false;

        // WiFi association can lag after returning from Settings; retry briefly.
        for (let attempt = 0; attempt < 4; attempt++) {
            if (attempt > 0) {
                await new Promise((r) => setTimeout(r, 700));
            }
            await tx.detectMode();
            this.updateStartButtonState();
            if (typeof tx.isSoftApConnected === "function" && tx.isSoftApConnected()) {
                return true;
            }
            if (this.isWifiConnected()) return true;
        }

        const httpsHint =
            typeof location !== "undefined" && location.protocol === "https:"
                ? " If this page is HTTPS, Firefox often blocks http://192.168.4.1 with no permission prompt — use Chrome Bluetooth, or open the app over HTTP on your LAN. You can test the AP in a new tab: http://192.168.4.1/ping"
                : "";
        if (this.robot && typeof this.robot.setStartFlowFeedback === "function") {
            this.robot.setStartFlowFeedback(
                "Still can't reach the robot. Stay connected to the Robot-… WiFi, wait a moment, then tap I'm connected again." +
                    httpsHint
            );
        }
        return false;
    }

    _renderEmptyDashboard() {
        if (!this.dashboardMount) return;
        this.dashboardMount.innerHTML = '';
        const empty = document.createElement('div');
        empty.className = 'robot-dashboard robot-dashboard--empty';
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = 'Choose a robot from the menu to open its dashboard.';
        empty.appendChild(p);
        this.dashboardMount.appendChild(empty);
    }

    async transmitPinSetup() {
        if (!this.transmitterInstance || !this.robot) return { ok: false, body: 'Missing robot or transmitter.' };
        return this.transmitterInstance.transmitPinSetup(this.robot.buildPinSetupMessage());
    }

    _actionIntervalMs() {
        const tx = this.transmitterInstance;
        if (tx && typeof tx.getActionIntervalMs === 'function') {
            return tx.getActionIntervalMs();
        }
        return 100;
    }

    startLoop() {
        if (this.loopIntervalId) return;
        this.loopIntervalId = setInterval(() => {
            this.transmitActionsMessage();
        }, this._actionIntervalMs());
    }

    stopLoop() {
        if (this.loopIntervalId) {
            clearInterval(this.loopIntervalId);
            this.loopIntervalId = null;
        }
    }

    /** Apply a new action Hz from the transmitter slider without stopping run state. */
    restartActionLoopIfRunning() {
        if (!this.isRunLoopActive()) return;
        this.stopLoop();
        this.startLoop();
    }

    _wireTransmitterHandlers(tx) {
        if (!tx) return;
        if (typeof tx.setReadyChangeHandler === 'function') {
            tx.setReadyChangeHandler(() => this._onTransmitterReadyChange());
        }
        if (typeof tx.setActionFrequencyChangeHandler === 'function') {
            tx.setActionFrequencyChangeHandler(() => this.restartActionLoopIfRunning());
        }
    }

    transmitActionsMessage() {
        if (!this.transmitterInstance || !this.robot) return;
        const message = this.robot.buildActionsMessage();
        const pending = this.transmitterInstance.transmitAction(message).then((res) => {
            this.actionTick += 1;
            if (!res.ok) {
                console.warn('Action failed:', res.body || 'unknown error');
            }
            return res;
        });
        this._actionTransmit = pending;
        return pending;
    }

    setControlStatus(_text, _cls = 'muted') {
        // Status blurb removed from UI; kept as a no-op for call sites.
    }

    isRunLoopActive() {
        return !!this.loopIntervalId;
    }

    /** The run toggle is on: the robot isn't paused (motor signals also need a ready transmitter). */
    isRobotOn() {
        return !!this.robot && !(typeof this.robot.isPaused === 'function' && this.robot.isPaused());
    }

    syncRunToggle() {
        const toggle = this.runToggle;
        if (!toggle) return;
        const on = this.isRobotOn();
        toggle.disabled = this._runToggleBusy || !this.robot;
        toggle.setAttribute('aria-checked', on ? 'true' : 'false');
        toggle.classList.toggle('is-on', on);
        toggle.classList.toggle('is-busy', !!this._runToggleBusy);
        toggle.title = !this.robot
            ? 'Select a robot first'
            : on
              ? 'Robot on — tap to pause'
              : 'Robot paused — tap to resume';
    }

    updateStartButtonState() {
        this.syncRunToggle();
    }

    /** A transmitter that becomes ready while the robot is on starts sending motor signals. */
    _onTransmitterReadyChange() {
        this.updateStartButtonState();
        if (this.isRobotOn() && this.isTransmitterReady() && !this._runToggleBusy) {
            void this.startTransmitLoop();
        }
    }

    /**
     * Talking head off: freeze the face mix, then command servos home when they are not already there.
     * Runs before pause so the head returns to center before audio and games stop.
     */
    async _homeTalkingHeadBeforePause() {
        const robot = this.robot;
        if (!robot || typeof robot.homeServosIfNeeded !== "function") return;

        this._runToggleBusy = true;
        this.syncRunToggle();
        try {
            if (typeof robot.stopMixClock === "function") robot.stopMixClock();
            const inFlight = this._actionTransmit;
            if (inFlight && typeof inFlight.then === "function") {
                try {
                    await inFlight;
                } catch (err) {
                    console.error("onStop in-flight action", err);
                }
            }
            const { message, changed } = robot.homeServosIfNeeded();
            if (
                changed &&
                message &&
                this.transmitterInstance &&
                typeof this.transmitterInstance.transmitAction === "function"
            ) {
                await this.transmitterInstance.transmitAction(message);
            }
        } catch (err) {
            console.error("onStop home transmit", err);
        } finally {
            this._runToggleBusy = false;
        }
    }

    /** Toggle off: talking head returns servos home first, then pause audio, game triggers, and agent replies. */
    async onStop() {
        const wasTransmitting = this.isRunLoopActive();
        this.stopLoop();
        this._runToggleBusy = false;

        const talkingHead = this.robot?.getDashboardKind?.() === "talkingHead";
        if (talkingHead) {
            await this._homeTalkingHeadBeforePause();
        }

        if (this.robot && typeof this.robot.pauseActivity === 'function') {
            this.robot.pauseActivity();
        }

        let restorePids = null;
        if (
            !talkingHead &&
            wasTransmitting &&
            this.robot &&
            typeof this.robot.syncActuatorsToHomeForTransmit === 'function'
        ) {
            this._runToggleBusy = true;
            this.syncRunToggle();
            const { message, restorePids: restore } = this.robot.syncActuatorsToHomeForTransmit();
            restorePids = restore;
            try {
                if (
                    message &&
                    this.transmitterInstance &&
                    typeof this.transmitterInstance.transmitAction === 'function'
                ) {
                    await this.transmitterInstance.transmitAction(message);
                }
            } catch (err) {
                console.error('onStop home transmit', err);
            } finally {
                if (typeof restorePids === 'function') restorePids();
                this._runToggleBusy = false;
            }
        }

        this.syncRunToggle();
    }

    /** Toggle on: resume where the robot paused, and send motor signals if a transmitter is ready. */
    async onStart() {
        if (this._runToggleBusy || !this.robot) return;
        if (typeof this.robot.resumeActivity === 'function') this.robot.resumeActivity();
        this.syncRunToggle();
        await this.startTransmitLoop();
    }

    async startTransmitLoop() {
        if (this._runToggleBusy || this.isRunLoopActive()) return;
        if (!this.isTransmitterReady() || !this.robot) return;

        this._runToggleBusy = true;
        this.syncRunToggle();
        try {
            const setupRes = await this.transmitPinSetup();
            if (!setupRes.ok) {
                console.error('Pin setup failed:', setupRes.body || setupRes.status);
                return;
            }
            this.actionTick = 0;
            this.startLoop();
        } catch (err) {
            console.error('Failed to start robot loop', err);
        } finally {
            this._runToggleBusy = false;
            this.syncRunToggle();
        }
    }

    async onRunToggleClick() {
        if (this._runToggleBusy) return;
        if (this.isRobotOn()) {
            await this.onStop();
        } else {
            await this.onStart();
        }
    }

    onTransmitterSelect() {
        this.stopLoop();
        if (!this.transmitterGuiMount || !this.transmitterListEl) return;
        if (
            this.transmitterInstance &&
            typeof this.transmitterInstance.destroy === 'function'
        ) {
            this.transmitterInstance.destroy();
        }
        this.transmitterGuiMount.innerHTML = '';
        this.transmitterInstance = null;
        const v = this.transmitterListEl.value;
        if (v === "wifi") {
            this.transmitterInstance = new WifiTransmitter(
                this.transmitterGuiMount,
                this._getTransmitterOptions()
            );
            this._wireTransmitterHandlers(this.transmitterInstance);
        } else if (v === "bluetooth") {
            this.transmitterInstance = new BluetoothTransmitter(
                this.transmitterGuiMount,
                this._getTransmitterOptions()
            );
            this._wireTransmitterHandlers(this.transmitterInstance);
        }
        this.updateStartButtonState();
    }

 
    onRobotSelect() {
        this.stopLoop();
        if (!this.robotListEl || !this.robotsData?.robots) return;
        const rawValue = this.robotListEl.value;
        if (rawValue === '') {
            this.setRobot(null);
            return;
        }
        const idx = Number(rawValue);
        const config = this.robotsData.robots[idx];
        if (config) {
            this.setRobot(config);
            this.closeSettings();
        } else {
            this.setRobot(null);
        }
    }

    /** Header reads the active character's name, or "Phone Robot" when none is chosen. */
    updateTitle() {
        if (!this.titleEl) return;
        const characterName = window.PhonebotCharacters?.activeCharacter?.()?.name || '';
        const pickable = this._robotUsesCharacters();
        this.titleEl.textContent = characterName || 'Phone Robot';
        this.titleEl.disabled = !pickable;
        this.titleEl.classList.toggle('app-title--pick', pickable);
        if (pickable) {
            this.titleEl.setAttribute('aria-haspopup', 'dialog');
            this.titleEl.setAttribute(
                'aria-label',
                characterName ? `${characterName}. Choose character` : 'Choose character'
            );
        } else {
            this.titleEl.removeAttribute('aria-haspopup');
            this.titleEl.removeAttribute('aria-label');
        }
    }

    buildGUI() {
        const root = document.getElementById('robotApp');
        if (!root) return;

        root.innerHTML = '';
        root.className = 'app-shell';

        this._settingsStack = [];
        this._settingsOpen = false;

        const header = document.createElement('header');
        header.className = 'app-header';
        const title = document.createElement('button');
        title.type = 'button';
        title.className = 'app-title';
        title.addEventListener('click', () => {
            if (!this._robotUsesCharacters()) return;
            this.robot.openCharacters();
        });
        this.titleEl = title;
        this.updateTitle();
        const characterEvent = window.PhonebotCharacters?.CHANGE_EVENT;
        if (characterEvent) {
            window.addEventListener(characterEvent, () => {
                this.updateTitle();
                this.syncUrlParams();
            });
        }
        const gameEvent = window.CustomMessagesGame?.GAME_CHANGE_EVENT;
        if (gameEvent) {
            window.addEventListener(gameEvent, () => this.syncUrlParams());
        }

        const headerActions = document.createElement('div');
        headerActions.className = 'app-header-actions';

        const runToggle = document.createElement('button');
        runToggle.type = 'button';
        runToggle.className = 'app-run-toggle';
        runToggle.setAttribute('role', 'switch');
        runToggle.setAttribute('aria-checked', 'false');
        runToggle.setAttribute('aria-label', 'Robot on / pause');
        runToggle.disabled = true;
        const runThumb = document.createElement('span');
        runThumb.className = 'app-run-toggle-thumb';
        runThumb.setAttribute('aria-hidden', 'true');
        runToggle.appendChild(runThumb);
        runToggle.addEventListener('click', () => {
            void this.onRunToggleClick();
        });
        this.runToggle = runToggle;

        const menuBtn = document.createElement('button');
        menuBtn.type = 'button';
        menuBtn.className = 'app-menu-btn';
        menuBtn.setAttribute('aria-label', 'Open menu');
        menuBtn.setAttribute('aria-haspopup', 'true');
        menuBtn.textContent = '⋮';
        menuBtn.addEventListener('click', () => this.openSettingsMenu());
        this.menuBtn = menuBtn;

        headerActions.appendChild(runToggle);
        headerActions.appendChild(menuBtn);
        header.appendChild(title);
        header.appendChild(headerActions);

        const main = document.createElement('main');
        main.className = 'app-main';

        const dashboard = document.createElement('div');
        dashboard.id = 'appDashboard';
        dashboard.className = 'app-dashboard';
        this.dashboardMount = dashboard;
        main.appendChild(dashboard);

        const sheet = document.createElement('div');
        sheet.id = 'appSettingsSheet';
        sheet.className = 'app-settings-sheet';
        sheet.hidden = true;
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        sheet.setAttribute('aria-label', 'Settings');

        const sheetHeader = document.createElement('div');
        sheetHeader.className = 'app-settings-header';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'app-settings-back';
        backBtn.textContent = '←';
        backBtn.setAttribute('aria-label', 'Back');
        backBtn.addEventListener('click', () => this.popSettings());
        this.settingsBackBtn = backBtn;

        const sheetTitle = document.createElement('h2');
        sheetTitle.className = 'app-settings-title';
        sheetTitle.textContent = 'Menu';
        this.settingsTitleEl = sheetTitle;

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'app-settings-close';
        closeBtn.textContent = '✕';
        closeBtn.setAttribute('aria-label', 'Close settings');
        closeBtn.addEventListener('click', () => this.closeSettings());

        sheetHeader.appendChild(backBtn);
        sheetHeader.appendChild(sheetTitle);
        sheetHeader.appendChild(closeBtn);

        const sheetBody = document.createElement('div');
        sheetBody.className = 'app-settings-body';
        this.settingsBodyEl = sheetBody;

        sheet.appendChild(sheetHeader);
        sheet.appendChild(sheetBody);

        // --- Settings page mounts (built once, shown via stack) ---
        const txPage = document.createElement('div');
        txPage.className = 'app-settings-page';
        txPage.dataset.page = 'transmitter';
        const txLabel = document.createElement('label');
        txLabel.htmlFor = 'appTransmitterSelect';
        txLabel.innerHTML = '<b>Transmitter</b>';
        const txSelect = document.createElement('select');
        txSelect.id = 'appTransmitterSelect';
        this.transmitterListEl = txSelect;
        this.transmitters.forEach((name) => {
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = name;
            txSelect.appendChild(opt);
        });
        const txMount = document.createElement('div');
        txMount.id = 'transmitterGuiMount';
        txMount.className = 'box';
        txMount.style.marginTop = '10px';
        this.transmitterGuiMount = txMount;
        txPage.appendChild(txLabel);
        txPage.appendChild(txSelect);
        txPage.appendChild(txMount);

        const robotSelectPage = document.createElement('div');
        robotSelectPage.className = 'app-settings-page';
        robotSelectPage.dataset.page = 'robotSelect';
        const robotLabel = document.createElement('label');
        robotLabel.htmlFor = 'appRobotSelect';
        robotLabel.innerHTML = '<b>Robot</b>';
        const select = document.createElement('select');
        select.id = 'appRobotSelect';
        this.robotListEl = select;
        const placeholderOpt = document.createElement('option');
        placeholderOpt.value = '';
        placeholderOpt.textContent = 'Select a robot...';
        select.appendChild(placeholderOpt);
        robotSelectPage.appendChild(robotLabel);
        robotSelectPage.appendChild(select);

        const robotPanelPage = document.createElement('div');
        robotPanelPage.className = 'app-settings-page';
        robotPanelPage.dataset.page = 'robotPanel';
        const mount = document.createElement('div');
        mount.id = 'robotGuiMount';
        mount.className = 'box';
        mount.style.marginTop = '0';
        mount.style.display = 'none';
        this.robotGuiMount = mount;
        robotPanelPage.appendChild(mount);

        const menuPage = document.createElement('div');
        menuPage.className = 'app-settings-page';
        menuPage.dataset.page = 'menu';
        this.settingsMenuEl = menuPage;

        const helpPage = this._buildHelpPage();
        const firmwarePage = this._buildFirmwarePage();

        this._settingsPages = {
            menu: menuPage,
            transmitter: txPage,
            robotSelect: robotSelectPage,
            robotPanel: robotPanelPage,
            help: helpPage,
            firmware: firmwarePage
        };

        const pageHold = document.createElement('div');
        pageHold.className = 'app-settings-page-hold';
        pageHold.hidden = true;
        Object.values(this._settingsPages).forEach((page) => pageHold.appendChild(page));
        sheet.appendChild(pageHold);

        root.appendChild(header);
        root.appendChild(main);
        root.appendChild(sheet);

        this._refreshSettingsMenu();
        this._renderEmptyDashboard();

        txSelect.addEventListener('change', () => this.onTransmitterSelect());
        txSelect.value = 'wifi';
        this.onTransmitterSelect();

        const data = window.ROBOTS_DATA;
        if (!data?.robots?.length) {
            console.error('window.ROBOTS_DATA is missing or empty (load robots.js before app.js).');
            const p = document.createElement('p');
            p.className = 'error';
            p.textContent = 'Could not load robot definitions.';
            dashboard.appendChild(p);
        } else {
            this.robotsData = data;
            data.robots.forEach((robot, i) => {
                const opt = document.createElement('option');
                opt.value = String(i);
                opt.textContent = robot.name || `Robot ${i}`;
                select.appendChild(opt);
            });
            select.addEventListener('change', () => this.onRobotSelect());
            select.value = '';
            this.updateStartButtonState();
            this.applyUrlSelection();
            window.addEventListener('popstate', () => this.applyUrlSelection());
        }
    }

    _settingsPageMeta(id) {
        const map = {
            menu: { title: 'Menu' },
            transmitter: { title: 'Transmitter' },
            robotSelect: { title: 'Robot Selection' },
            robotPanel: { title: 'Robot Panel' },
            help: { title: 'Help' },
            firmware: { title: 'Firmware' }
        };
        return map[id] || { title: id };
    }

    _buildHelpPage() {
        const page = document.createElement('div');
        page.className = 'app-settings-page app-help-page';
        page.dataset.page = 'help';

        const groups = [
            {
                sections: [
                    {
                        title: 'What is this app for?',
                        body: [
                            'This app is built to control simple servo motor robots from your phone or PC web browser over WiFi or Bluetooth. This gives them access to the camera, microphone, speakers, internet, AI, and a touch screen user interface.',
                            'It is intended to run particular robots produced by Contraption Cart, available as kits or laser cutting files.'
                        ]
                    },
                    {
                        title: 'Can I use my own controller?',
                        body: [
                            'You can purchase our plug-and-play custom controller, which has built-in power distribution to the servos, or you may use your own.',
                            'Recommended board: ESP32-S3 with 16 MB flash. Other supported boards: ESP32.',
                            'You will need to flash our firmware so the board can talk to this app, and use the pins designated in the app’s robot settings.'
                        ]
                    },
                    {
                        title: 'How do I connect?',
                        body: [
                            'If you purchased the kit from Contraption Cart, the board will be ready to go with firmware flashed. You can run the robot straight away by following the Bluetooth startup prompts, or open the Transmitter menu and select Bluetooth.',
                            'If the firmware says it is out of date, you must update it over your own WiFi.',
                            '1) Connect to the robot’s Bluetooth, or to its own WiFi access point in your phone’s WiFi settings. It will be called robot-XXXX.',
                            '2) You can now send the robot your home WiFi or phone hotspot name and password.',
                            '3) Disconnect from the robot’s WiFi. It should then connect over your home WiFi.',
                            '4) You can now update the firmware if it says it is out of date.',
                            'A blank robot board is flashed from Firmware in the firmware menu, from a PC over USB.'
                        ]
                    }
                ]
            },
            {
                heading: 'Power',
                sections: [
                    {
                        title: 'What power supply do I need?',
                        body: [
                            'The board is intended to run off a typical 5 V USB phone charger, ideally 3 A. A 2 A charger can work if you are only using up to 5 micro servos.',
                            'Prefer a decent cable. Weak cables drop voltage when several servos move.'
                        ]
                    },
                    {
                        title: 'How many servos can I run?',
                        body: [
                            'Aim for about 3 A max continuous current on the servo rail, the same as a typical USB phone charger.',
                            '8 micro servos: fine for moderate motion. A stall can make the charger limit or cut power until the load falls.',
                            '8 standard servos: light loads only. A stall can pull several amps. Prefer ≤6 standards, and avoid holding against a jam.',
                            '5 standard servos with light motion (and brief spikes) is a practical USB budget.',
                            'Servos and the ESP share the same 5 V rail. A heavy stall can sag or shut down the USB supply, so the link can drop with the servos.'
                        ]
                    },
                    {
                        title: 'Current limits (typical hobby servos at 5 V)',
                        body: [
                            'Micro (e.g. SG90): free motion ~100–200 mA each; stall ~500–800 mA.',
                            'Standard (e.g. MG995 class): free motion ~200–500 mA each; stall ~1.5–2.5 A.',
                            'Idle holding with no external load is much lower (tens of mA per servo).',
                            'Stay under about 3 A continuous on the servo rail. Brief start spikes are normal; a sustained stall of several servos is not.'
                        ]
                    },
                    {
                        title: 'What happens if I overload?',
                        body: [
                            'The board is rated for 3 A continuous, the same as most USB phone chargers. It relies on your charger’s built-in overload protection.',
                            'If the servos draw more than the charger can supply, the charger’s internal fuse limits the current or cuts power to the controller and servo motors until the load falls and the charger resets.',
                            'That keeps both the charger and the board within what they are built for.'
                        ]
                    }
                ]
            },
            {
                heading: 'Talking head',
                sections: [
                    {
                        title: 'What should it do?',
                        body: [
                            'Its eyes should track the user’s face left to right in the phone camera. Eye and eyebrow positions are also randomised.',
                            'The mouth should move in sync with audio played by the app.',
                            'You can have conversations and play games with AI inside the character. You can create your own custom character interactions with audio files and AI prompts.'
                        ]
                    },
                    {
                        title: 'How do I talk to it?',
                        body: [
                            'On Talking head, the start steps pair the robot, ask you to turn the volume up, and ask you to put the phone behind the character’s forehead. The QR code on the forehead opens this app.',
                            'The character listens while you hold the on-screen Hold to talk button, or while you lean in close to the camera. It stops when you let go or lean back.'
                        ]
                    },
                    {
                        title: 'How can I make my own character?',
                        body: [
                            'Open the characters panel in the Talking head robot panel and click New.',
                            'Give it a name, a bio, and select a suitable AI voice. Add games to your character, then add messages to those games.',
                            'Messages can simply be your own audio files for the character to speak, or they can be prompts sent to an AI agent for them to answer in real time.'
                        ]
                    },
                    {
                        title: 'When do messages play?',
                        body: [
                            'Each message has a trigger: when the game loads, when a face is seen or lost, when speech finishes, after another message, or after the player or the character has spoken a set number of times.',
                            'A delay waits that many seconds before it runs. Pause during chat, when it is not 0, freezes that wait and stops the line while someone is talking, then continues it after the character has been quiet for that many seconds. Under "Only fire if", you can require a user’s face to be present or absent in the camera.',
                            'After it ends, the game can wait for the next trigger, play another message, or leave the game.'
                        ]
                    },
                    {
                        title: 'What does AI credit pay for?',
                        body: [
                            'Live replies, and generating new spoken audio, use hosted AI credit. Audio you upload, and clips already saved in the character, keep playing after the credit runs out.',
                            'There is no subscription. Tap the credit bar and choose an amount. That amount becomes the credit.',
                            'Credit starts at AUD$2, which should give around 30 minutes of solid, no-pause conversation. For you to ask a question and have a reply, expect to use up about 1 cent Australian of credit. Using AI image prompts will use up credit more quickly.',
                            'Unused credit lasts 7 days, and using it starts that timer again.'
                        ]
                    },
                    {
                        title: 'How are my characters saved?',
                        body: [
                            'All data for your custom characters, such as audio files, bio descriptions, and prompts, is saved in your web browser and can be downloaded to your device as a zip file.',
                            'They are not saved in the cloud. Download and share that zip if you want to run your character on a different device.'
                        ]
                    },
                    {
                        title: 'What if I clear this browser?',
                        body: [
                            'Custom characters are stored in this browser. Clearing this site’s data, or opening a private window, removes them unless you already downloaded the zip.',
                            'Characters that ship with the app load again on their own. A character you made has to be uploaded from its zip.'
                        ]
                    },
                    {
                        title: 'Tutorial videos',
                        body: [
                            'Watch the build, electronics, and custom character videos.'
                        ],
                        link: {
                            href: 'https://www.contraptioncart.com/talking-head-help/',
                            text: 'Talking head help'
                        }
                    }
                ]
            }
        ];

        for (const group of groups) {
            if (group.heading) {
                const heading = document.createElement('h3');
                heading.className = 'app-help-heading';
                heading.textContent = group.heading;
                page.appendChild(heading);
            }
            for (const section of group.sections) {
                const details = document.createElement('details');
                details.className = 'cursor-collapsible-panel app-help-section';
                const summary = document.createElement('summary');
                summary.textContent = section.title;
                details.appendChild(summary);
                const body = document.createElement('div');
                body.className = 'app-help-section-body';
                for (const paragraph of section.body) {
                    const p = document.createElement('p');
                    p.textContent = paragraph;
                    body.appendChild(p);
                }
                if (section.link) {
                    const p = document.createElement('p');
                    const a = document.createElement('a');
                    a.href = section.link.href;
                    a.textContent = section.link.text || section.link.href;
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                    p.appendChild(a);
                    body.appendChild(p);
                }
                details.appendChild(body);
                page.appendChild(details);
            }
        }

        return page;
    }

    _buildFirmwarePage() {
        const page = document.createElement('div');
        page.className = 'app-settings-page app-firmware-page';
        page.dataset.page = 'firmware';

        const intro = document.createElement('p');
        intro.className = 'muted';
        intro.textContent =
            'Boards with old firmware can be updated over WiFi in the Transmitter section of this app. For a new blank board, remove all motors and plug it in via the USB port. Use a PC, not a phone. It may come up as a USB-JTAG device.';
        page.appendChild(intro);

        const steps = document.createElement('p');
        steps.textContent =
            'Hold down the boot button on the board while you pulse the reset button, then click Done.';
        page.appendChild(steps);

        const board = document.createElement('p');
        board.className = 'app-firmware-board';
        board.hidden = true;
        this._firmwareBoardEl = board;
        page.appendChild(board);

        const status = document.createElement('p');
        status.className = 'app-firmware-status muted';
        status.hidden = true;
        status.setAttribute('aria-live', 'polite');
        this._firmwareStatusEl = status;
        page.appendChild(status);

        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Done';
        this._firmwareFlashBtn = button;
        button.addEventListener('click', () => this._flashFirmwareOverUsb());
        page.appendChild(button);

        const alt = document.createElement('p');
        alt.className = 'muted app-firmware-alt';
        alt.textContent =
            'Flashing from this page is for a 16MB ESP32-S3 or a 4MB classic ESP32. For another S3 flash size, download the firmware and flash it with the Arduino IDE or esptool.';
        page.appendChild(alt);

        const supported = document.createElement('p');
        supported.className = 'app-firmware-supported';
        supported.textContent = 'Supported boards';
        page.appendChild(supported);

        const list = document.createElement('ul');
        list.className = 'app-firmware-downloads';
        const boards = typeof PhonebotUsbFlash !== 'undefined' ? PhonebotUsbFlash.boards : null;
        const order = boards ? ['s3', 'classic'] : [];
        const notes = {
            s3: 'runs on 4MB, 8MB, 16MB, and 32MB flash. Not on 2MB.',
            classic: 'classic board, 4MB flash.'
        };
        for (const key of order) {
            const board = boards[key];
            const item = document.createElement('li');
            const link = document.createElement('a');
            link.href = '#';
            link.textContent = board.label;
            link.addEventListener('click', (event) => {
                event.preventDefault();
                this._downloadFirmware(board);
            });
            item.appendChild(link);
            if (notes[key]) {
                item.appendChild(document.createTextNode(' — ' + notes[key]));
            }
            list.appendChild(item);
        }
        page.appendChild(list);

        return page;
    }

    _setFirmwareStatus(state) {
        const status = this._firmwareStatusEl;
        if (!status) return;
        const text = state && state.text ? state.text : '';
        status.textContent = text;
        status.hidden = !text;
        status.className = 'app-firmware-status';
        if (!state || state.phase === 'searching' || state.phase === 'flashing' || state.phase === 'found' || state.phase === 'download') {
            status.classList.add('muted');
        } else if (state.phase === 'done') {
            status.classList.add('ok');
        } else if (state.phase === 'error') {
            status.classList.add('error');
        }
        const board = this._firmwareBoardEl;
        if (board && state && state.board) {
            board.hidden = false;
            board.textContent = 'Board: ' + state.board;
        } else if (board && state && state.phase === 'searching') {
            board.hidden = true;
            board.textContent = '';
        }
    }

    async _flashFirmwareOverUsb() {
        const button = this._firmwareFlashBtn;
        if (!button || button.disabled) return;
        if (typeof PhonebotUsbFlash === 'undefined') {
            this._setFirmwareStatus({
                phase: 'error',
                text: 'USB flasher is not loaded.'
            });
            return;
        }
        button.disabled = true;
        try {
            await PhonebotUsbFlash.flash((state) => this._setFirmwareStatus(state));
        } catch (e) {
            const name = e && e.name;
            const cancelled = name === 'NotFoundError' || name === 'AbortError';
            this._setFirmwareStatus({
                phase: 'error',
                text: cancelled
                    ? 'No board selected.'
                    : (e && e.message ? e.message : 'Flash failed.')
            });
        } finally {
            button.disabled = false;
        }
    }

    async _downloadFirmware(board) {
        if (!board || typeof PhonebotUsbFlash === 'undefined') return;
        if (this._firmwareDownloadBusy || PhonebotUsbFlash._busy) return;
        this._firmwareDownloadBusy = true;
        this._setFirmwareStatus({
            phase: 'download',
            text: 'Preparing ' + board.label + ' download…'
        });
        try {
            await PhonebotUsbFlash.download(board);
            this._setFirmwareStatus({ phase: 'download', text: '' });
        } catch (e) {
            this._setFirmwareStatus({
                phase: 'error',
                text: e && e.message ? e.message : 'Download failed.'
            });
        } finally {
            this._firmwareDownloadBusy = false;
        }
    }

    _refreshSettingsMenu() {
        if (!this.settingsMenuEl) return;
        // Banner is moved into this menu; detach before clearing or innerHTML destroys it.
        const banner =
            this._appBuildBanner || document.getElementById('appBuildBanner');
        if (banner) {
            this._appBuildBanner = banner;
            banner.remove();
        }
        this.settingsMenuEl.innerHTML = '';
        const list = document.createElement('div');
        list.className = 'app-settings-nav';

        const items = [
            { id: 'transmitter', label: 'Transmitter' },
            { id: 'robotSelect', label: 'Robot Selection' }
        ];
        if (this.robot) {
            items.push({
                id: 'robotPanel',
                label: `Robot Panel (${this.robot.name || 'robot'})`
            });
        }
        items.push({ id: 'help', label: 'Help' });
        items.push({ id: 'firmware', label: 'Firmware' });

        for (const item of items) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'app-settings-nav-item';
            btn.textContent = item.label;
            btn.addEventListener('click', () => this.pushSettings(item.id));
            list.appendChild(btn);
        }

        if (banner) {
            banner.hidden = false;
            banner.className = 'app-build-banner muted';
            list.appendChild(banner);
        }

        this.settingsMenuEl.appendChild(list);
    }

    openSettingsMenu() {
        this._settingsStack = ['menu'];
        this._showSettingsStack();
    }

    openSettings(pageId) {
        this._settingsStack = ['menu'];
        if (pageId && pageId !== 'menu') this._settingsStack.push(pageId);
        this._showSettingsStack();
    }

    pushSettings(pageId) {
        if (!pageId) return;
        if (!this._settingsOpen) {
            this.openSettings(pageId);
            return;
        }
        const top = this._settingsStack[this._settingsStack.length - 1];
        if (top === pageId) return;
        this._settingsStack.push(pageId);
        this._showSettingsStack();
    }

    popSettings() {
        if (!this._settingsOpen) return;
        if (this._settingsStack.length <= 1) {
            this.closeSettings();
            return;
        }
        this._settingsStack.pop();
        this._showSettingsStack();
    }

    closeSettings() {
        this._settingsOpen = false;
        this._settingsStack = [];
        const sheet = document.getElementById('appSettingsSheet');
        if (sheet) sheet.hidden = true;
        if (this.settingsBodyEl) this.settingsBodyEl.innerHTML = '';
        if (this.menuBtn) this.menuBtn.setAttribute('aria-expanded', 'false');
        // Park pages so they are not destroyed
        const hold = document.querySelector('.app-settings-page-hold');
        if (hold && this._settingsPages) {
            Object.values(this._settingsPages).forEach((page) => {
                if (page.parentNode !== hold) hold.appendChild(page);
            });
        }
    }

    _showSettingsStack() {
        const sheet = document.getElementById('appSettingsSheet');
        if (!sheet || !this.settingsBodyEl || !this._settingsPages) return;
        this._settingsOpen = true;
        sheet.hidden = false;
        if (this.menuBtn) this.menuBtn.setAttribute('aria-expanded', 'true');

        const hold = document.querySelector('.app-settings-page-hold');
        if (hold) {
            Object.values(this._settingsPages).forEach((page) => {
                if (page.parentNode !== hold) hold.appendChild(page);
            });
        }

        const pageId = this._settingsStack[this._settingsStack.length - 1] || 'menu';
        const page = this._settingsPages[pageId];
        this.settingsBodyEl.innerHTML = '';
        if (page) this.settingsBodyEl.appendChild(page);

        const meta = this._settingsPageMeta(pageId);
        if (this.settingsTitleEl) this.settingsTitleEl.textContent = meta.title;
        if (this.settingsBackBtn) {
            this.settingsBackBtn.hidden = this._settingsStack.length <= 1;
        }
    }
}
