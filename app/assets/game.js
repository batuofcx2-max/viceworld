// Tarayıcı katmanı: ekran yerleşimi, dokunma olayları, HUD, menüler ve oyun döngüsü.
(function () {
	'use strict';
	const L = window.ViceLogic;
	const Version = '0.2.0';
	const MiniPeriod = 50; // mini harita yenileme aralığı (ms)
	const SaveKey = 'viceworld.save.slot1';
	const SettingsKey = 'viceworld.settings';
	const MaxPixelRatio = 1.75;

	const $ = (id) => document.getElementById(id);
	const stage = $('stage');
	const canvas = $('view');
	const hud = $('hud');
	const touch = $('touch');
	const menu = $('menu');
	const fatal = $('fatal');
	const mapScreen = $('map-screen');
	const mapCanvas = $('map-view');
	const miniCanvas = $('minimap');
	const log = (message) => console.log('[ViceTest] ' + message);

	let failed = false;
	function showFatal(text) {
		failed = true;
		fatal.hidden = false;
		fatal.textContent = text;
	}
	window.addEventListener('error', (event) => {
		log(`ScriptError ${event.message} @${event.filename || ''}:${event.lineno || 0}`);
		showFatal('Beklenmeyen hata: ' + event.message);
	});

	// Android uygulamasında kayıt SharedPreferences'a, tarayıcıda localStorage'a yazılır.
	const native = window.ViceAndroid || null;
	const storage = native
		? { load: () => native.load() || null, save: (text) => native.save(text) }
		: {
			load: () => {
				try {
					return window.localStorage.getItem(SaveKey);
				} catch (error) {
					return null;
				}
			},
			save: (text) => {
				try {
					window.localStorage.setItem(SaveKey, text);
					return true;
				} catch (error) {
					return false;
				}
			},
		};

	// ---------------------------------------------------------------- Ses
	function loadSettings() {
		let saved = null;
		try {
			saved = JSON.parse((native && native.loadSettings ? native.loadSettings() : window.localStorage.getItem(SettingsKey)) || 'null');
		} catch (error) {
			saved = null;
		}
		return { music: !saved || saved.music !== false, sfx: !saved || saved.sfx !== false };
	}
	function saveSettings() {
		try {
			const text = JSON.stringify(settings);
			if (native && native.saveSettings) native.saveSettings(text);
			else window.localStorage.setItem(SettingsKey, text);
		} catch (error) {
			log('SettingsError ' + error.message);
		}
	}
	const settings = loadSettings();

	let sound = null;
	let soundAllowed = true; // uygulama arka plandayken false
	let soundHeard = false;
	let soundState = '';
	// Ses motoru kurulur ve başlatılır. Tarayıcılar ilk dokunuştan önce sesi başlatmayabilir.
	function wakeSound() {
		if (!soundAllowed) return;
		const Context = window.AudioContext || window.webkitAudioContext;
		if (!Context) return;
		try {
			if (!sound) sound = new window.ViceAudio.SoundEngine(new Context(), settings);
			if (sound.ctx.state !== 'running') sound.ctx.resume();
		} catch (error) {
			log('AudioError ' + error.message);
		}
	}
	function sleepSound() {
		if (sound && sound.ctx.state === 'running') sound.ctx.suspend();
	}
	function playSounds() {
		const events = session.events.splice(0);
		if (!sound) return;
		if (sound.ctx.state !== soundState) {
			soundState = sound.ctx.state;
			log(`Audio state=${soundState} music=${settings.music ? 1 : 0} sfx=${settings.sfx ? 1 : 0}`);
		}
		if (soundState !== 'running') return;
		sound.update(window.ViceAudio.direct(session.audioState()));
		for (const event of events) sound.play(event);
		if (!soundHeard) {
			const level = sound.level();
			if (level > 0.004) {
				soundHeard = true;
				log(`Audio level=${level.toFixed(3)}`);
			}
		}
	}
	window.addEventListener('pointerdown', wakeSound, true);
	window.addEventListener('keydown', wakeSound, true);

	let session;
	let renderer;
	try {
		session = new window.ViceSession.GameSession({ missions: window.ViceMissions, storage, log });
		renderer = new window.ViceRender.Renderer(canvas, session.pieces, L.City, window.ViceRoads);
	} catch (error) {
		log('ScriptError ' + error.message);
		showFatal(error.message);
		return;
	}
	if (session.error) {
		log('ScriptError mission data: ' + session.error);
		showFatal('Görev verisi hatalı: ' + session.error);
		return;
	}

	// ---------------------------------------------------------------- Yerleşim
	let screen = { width: 1, height: 1, rotated: false };
	let quality = 1;

	function layout() {
		const w = window.innerWidth;
		const h = window.innerHeight;
		// Tarayıcı dikey tutuluyorsa oyun yan çevrilir (uygulama zaten yataya kilitli).
		const rotated = !native && h > w;
		screen = { width: rotated ? h : w, height: rotated ? w : h, rotated };
		stage.style.width = screen.width + 'px';
		stage.style.height = screen.height + 'px';
		stage.style.transform = rotated ? `translate(${w}px, 0) rotate(90deg)` : 'none';
		stage.style.setProperty('--u', screen.height / 100 + 'px');
		session.router.setScreen(screen.width, screen.height);
		session.router.releaseAll();
		renderer.resize(screen.width, screen.height, Math.min(window.devicePixelRatio || 1, MaxPixelRatio) * quality);
		mapDirty = true;
		reportPending = true;
	}

	const toStage = (x, y) => (screen.rotated ? { x: y, y: window.innerWidth - x } : { x, y });
	const toClient = (x, y) => (screen.rotated ? { x: window.innerWidth - y, y: x } : { x, y });

	// Otomatik sınamalar için denetimlerin fiziksel piksel konumları.
	let reportPending = true;
	function devicePoint(x, y) {
		const p = toClient(x, y);
		const ratio = window.devicePixelRatio || 1;
		return `${Math.round(p.x * ratio)},${Math.round(p.y * ratio)}`;
	}

	function reportLayout() {
		if (!reportPending) return;
		if (shown === 'map' && !mapView) return;
		reportPending = false;
		if (shown === 'map') {
			const view = mapView;
			const topLeft = view.points(view.left, view.top);
			const bottomRight = view.points(view.left + view.size, view.top + view.size);
			log(`MapButtons ${buttonList(mapScreen)} city=${topLeft};${bottomRight}`);
		} else if (shown === 'playing') {
			const router = session.router;
			const stick = { x: 260 * router.scale, y: router.height - 250 * router.scale };
			const parts = L.buttonNames.map((name) => {
				const c = router.center(name);
				return `${name}=${devicePoint(c.x, c.y)}`;
			});
			log(`Controls stick=${devicePoint(stick.x, stick.y)} radius=${Math.round(router.stickRadius * (window.devicePixelRatio || 1))} ${parts.join(' ')}`);
		} else if (shown) {
			log(`MenuButtons ${shown} ${buttonList(menu)}`);
		}
	}

	function buttonList(container) {
		const ratio = window.devicePixelRatio || 1;
		return Array.from(container.querySelectorAll('button'))
			.filter((button) => !button.hidden)
			.map((button) => {
				const r = button.getBoundingClientRect();
				return `${button.dataset.action}=${Math.round((r.left + r.width / 2) * ratio)},${Math.round((r.top + r.height / 2) * ratio)}`;
			})
			.join(' ');
	}

	// ---------------------------------------------------------------- Dokunma
	touch.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		const p = toStage(event.clientX, event.clientY);
		session.router.start(event.pointerId, p.x, p.y);
		try {
			touch.setPointerCapture(event.pointerId);
		} catch (error) {
			// Bazı tarayıcılar yakalamayı reddedebilir; olaylar yine bu katmana gelir.
		}
	});
	touch.addEventListener('pointermove', (event) => {
		event.preventDefault();
		const p = toStage(event.clientX, event.clientY);
		session.router.move(event.pointerId, p.x, p.y);
	});
	for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
		touch.addEventListener(type, (event) => session.router.end(event.pointerId));
	}
	window.addEventListener('contextmenu', (event) => event.preventDefault());

	window.addEventListener('keydown', (event) => {
		if (event.code === 'Escape' || event.code === 'KeyP') {
			if (!event.repeat) {
				session.back();
				syncMenu();
			}
			return;
		}
		if (session.flow === 'map' && event.code === 'KeyM' && !event.repeat) {
			session.closeMap();
			syncMenu();
			return;
		}
		if (session.flow !== 'playing') return;
		session.keyDown(event.code);
		if (event.code === 'Space') event.preventDefault();
	});
	window.addEventListener('keyup', (event) => session.keyUp(event.code));

	// ---------------------------------------------------------------- HUD
	const captions = { pause: 'II', jump: 'ZIPLA', sprint: 'KOŞ', interact: 'ETKİLEŞİM', gas: 'GAZ', brake: 'FREN', handbrake: 'EL FR.', camera: 'KAMERA', exit: 'İN' };
	const buttons = {};
	for (const name of L.buttonNames) {
		if (name === 'map') continue; // dokunma alanı mini haritanın kendisidir
		const element = document.createElement('div');
		element.className = 'btn';
		element.id = 'btn-' + name;
		element.textContent = captions[name];
		$('buttons').appendChild(element);
		buttons[name] = element;
	}

	function setStyle(element, values) {
		for (const key in values) {
			if (element.style[key] !== values[key]) element.style[key] = values[key];
		}
	}
	function setText(element, value) {
		if (element.textContent !== value) element.textContent = value;
	}
	function setHidden(element, value) {
		if (element.hidden !== value) element.hidden = value;
	}
	const px = (value) => Math.round(value * 10) / 10 + 'px';
	function placeCircle(element, x, y, radius) {
		setStyle(element, { left: px(x - radius), top: px(y - radius), width: px(radius * 2), height: px(radius * 2) });
	}

	let lastInteraction = '';
	let lastMini = 0;
	function drawMinimap() {
		const state = session.mapState();
		if (!state) return;
		const router = session.router;
		const c = router.center('map');
		const radius = router.radius('map');
		placeCircle(miniCanvas, c.x, c.y, radius);
		const size = Math.round(radius * 2 * Math.min(window.devicePixelRatio || 1, 2));
		if (miniCanvas.width !== size) miniCanvas.width = miniCanvas.height = size;
		window.ViceMap.drawMini(miniCanvas.getContext('2d'), size, state);
	}

	function updateHud() {
		const router = session.router;
		const state = session.hud();
		const s = router.scale;
		const t = L.clamp(screen.height / 720, 0.55, 1.5);

		for (const name of L.buttonNames) {
			const element = buttons[name];
			if (!element) continue;
			const visible = router.visible(name);
			setHidden(element, !visible);
			if (!visible) continue;
			const c = router.center(name);
			const radius = router.radius(name);
			placeCircle(element, c.x, c.y, radius);
			const label = name === 'interact' ? state.interact : captions[name];
			setText(element, label);
			setStyle(element, { fontSize: px(Math.max(radius * (name === 'pause' ? 0.6 : 0.4), 9)) });
			element.classList.toggle('lit', router.held(name) || (name === 'sprint' && state.sprint));
		}

		const base = router.stickCenter();
		const knob = router.knobOffset();
		const radius = router.stickRadius;
		placeCircle($('stick-base'), base.x, base.y, radius);
		placeCircle($('stick-knob'), base.x + knob.x, base.y + knob.y, radius * 0.4);
		setText($('stick-hint'), state.inCar ? '< DİREKSİYON >' : '');
		setStyle($('stick-base'), { fontSize: px(Math.max(16 * s, 9)) });

		const now = performance.now();
		if (now - lastMini >= MiniPeriod) {
			lastMini = now;
			drawMinimap();
		}

		const mission = $('mission');
		const pause = router.center('pause');
		const missionLeft = pause.x + 80 * s;
		setStyle(mission, { left: px(missionLeft), top: px(24 * s), maxWidth: px(Math.min(screen.width * 0.47, 640 * t)), fontSize: px(22 * t) });
		setText($('m-title'), state.title);
		setText($('m-objective'), state.objective);
		setText($('m-detail'), state.detail);
		setText($('m-gps'), state.gps);
		setHidden($('m-gps'), !state.gps);

		setStyle($('money'), { right: px(40 * s), top: px(30 * s), fontSize: px(36 * t) });
		setText($('money'), state.money);
		setStyle($('speed'), { right: px(40 * s), top: px(30 * s + 46 * t), fontSize: px(42 * t) });
		setText($('speed'), state.inCar ? `${state.speed} KM/H` : '');

		const starsElement = $('stars');
		setHidden(starsElement, !state.wanted);
		if (state.wanted) {
			setText($('stars-lit'), '★'.repeat(state.wanted));
			setText($('stars-dim'), '★'.repeat(5 - state.wanted));
			starsElement.classList.toggle('search', state.searching);
			setStyle(starsElement, { right: px(40 * s), top: px(30 * s + (state.inCar ? 100 : 48) * t), fontSize: px(40 * t) });
		}
		const meter = $('meter');
		const arresting = state.arrest > 0.02;
		const hiding = !arresting && state.wanted > 0 && state.safe > 0.02;
		setHidden(meter, !arresting && !hiding);
		if (arresting || hiding) {
			setText($('meter-label'), arresting ? 'YAKALANIYORSUN · UZAKLAŞ!' : 'SAKLANIYORSUN');
			meter.classList.toggle('safe', hiding);
			setStyle($('meter-fill'), { width: Math.round((arresting ? state.arrest : state.safe) * 100) + '%' });
			setStyle(meter, { bottom: px(40 * s), fontSize: px(24 * t), width: px(Math.min(screen.width * 0.3, 460 * t)) });
		}
		const banner = $('banner');
		setHidden(banner, !state.banner);
		if (state.banner) {
			setText($('banner-title'), state.banner.text);
			setText($('banner-detail'), state.banner.detail);
			setStyle(banner, { fontSize: px(30 * t) });
		}

		const toast = $('toast');
		const showToast = !!state.toast && !state.banner; // yakalanma yazısının üstüne binmesin
		setHidden(toast, !showToast);
		if (showToast) {
			setText(toast, state.toast);
			setStyle(toast, { top: px(Math.max(260 * s, mission.offsetTop + mission.offsetHeight + 8)), fontSize: px(26 * t) });
		}
		if (state.interact !== lastInteraction) {
			lastInteraction = state.interact;
			if (state.interact) log('Interaction ' + state.interact);
		}
	}

	// ---------------------------------------------------------------- Menüler
	let shown = '';
	let confirmNew = false;
	let averageFps = 0;

	function note(text) {
		setText($('menu-note'), text);
	}

	function showSettings() {
		setText($('b-music'), `MÜZİK: ${settings.music ? 'AÇIK' : 'KAPALI'}`);
		setText($('b-sfx'), `SES: ${settings.sfx ? 'AÇIK' : 'KAPALI'}`);
	}

	function showMenu(kind) {
		const main = kind === 'main';
		menu.classList.toggle('pause', !main);
		const visible = {
			continue: main && session.hasSave(),
			new: main,
			resume: !main,
			map: !main,
			save: !main,
			main: !main,
			quit: main && !!native,
			music: true,
			sfx: true,
		};
		for (const button of menu.querySelectorAll('button')) button.hidden = !visible[button.dataset.action];
		showSettings();
		$('b-continue').classList.toggle('primary', true);
		$('b-new').classList.toggle('primary', !visible.continue);
		confirmNew = false;
		setText($('b-new'), 'YENİ OYUN');
		setText($('menu-heading'), main ? 'VICE WORLD MOBILE' : 'DURAKLATILDI');
		setText($('menu-sub'), main ? 'Porto Mercan  |  Aşama 2 · hafif Android sürümü' : '');
		setText($('menu-help'), main
			? 'Sol parmak: yürü / direksiyon  ·  Sağ parmak: etrafa bak  ·  Arabaya yaklaşınca BİN  ·  Mini haritaya dokun: harita'
			: (averageFps ? `Son ölçülen hız: ${averageFps} FPS  ·  Trafik yoğunluğu ${session.traffic.level + 1}/4` : ''));
		setText($('menu-version'), `Sürüm ${native && native.version ? native.version() : Version} · özgün evren · Unreal sürümü değil`);
		note(main ? '' : session.pauseSaved ? 'Otomatik kaydedildi.' : 'Kayıt başarısız!');
	}

	function syncMenu() {
		const wanted = session.flow === 'menu' ? 'main' : session.flow === 'paused' ? 'pause' : session.flow === 'map' ? 'map' : 'playing';
		if (wanted === shown) return;
		shown = wanted;
		const playing = wanted === 'playing';
		menu.hidden = wanted !== 'main' && wanted !== 'pause';
		mapScreen.hidden = wanted !== 'map';
		hud.hidden = !playing;
		touch.hidden = !playing;
		if (wanted === 'main' || wanted === 'pause') showMenu(wanted);
		if (wanted === 'map') {
			mapView = null;
			mapDirty = true;
		}
		if (wanted === 'main') log(`MainMenuShown hasSave=${session.hasSave() ? 1 : 0}`);
		if (playing) {
			lastMini = 0;
			updateHud();
		}
		lastInteraction = '';
		reportPending = true;
	}

	function activate(button) {
		const action = button.dataset.action;
		wakeSound();
		if (action === 'music' || action === 'sfx') {
			settings[action] = !settings[action];
			saveSettings();
			if (sound) sound.setSettings(settings);
			showSettings();
			log(`Settings music=${settings.music ? 1 : 0} sfx=${settings.sfx ? 1 : 0}`);
		}
		if (sound) sound.play({ type: 'click' });
		if (action === 'new') {
			if (session.hasSave() && !confirmNew) {
				confirmNew = true;
				setText(button, 'KAYIT SİLİNECEK - ONAYLA');
				reportPending = true;
				return;
			}
			session.newGame();
		} else if (action === 'continue') {
			const result = session.continueGame();
			if (!result.ok) note(result.note);
		} else if (action === 'resume') {
			session.resume();
		} else if (action === 'map') {
			session.openMap();
		} else if (action === 'close') {
			session.closeMap();
		} else if (action === 'clear') {
			session.clearWaypoint();
			mapDirty = true;
			reportPending = true;
		} else if (action === 'save') {
			note(session.save() ? 'Oyun kaydedildi.' : 'Kayıt başarısız!');
		} else if (action === 'main') {
			if (!session.toMainMenu()) note('Kayıt başarısız! Oturum kapatılmadı.');
		} else if (action === 'quit' && native) {
			native.quit();
		}
		syncMenu();
	}

	// Düğmeler işaretçi olaylarıyla çalışır: başka bir parmak ekranda dururken "click" üretilmez.
	const pressed = new Map();
	let lastPointerAction = -Infinity;
	for (const container of [menu, mapScreen]) {
		container.addEventListener('pointerdown', (event) => {
			const button = event.target.closest('button');
			if (button) pressed.set(event.pointerId, button);
		});
		container.addEventListener('pointercancel', (event) => pressed.delete(event.pointerId));
		container.addEventListener('pointerup', (event) => {
			const button = pressed.get(event.pointerId);
			pressed.delete(event.pointerId);
			if (!button || button.hidden) return;
			const under = document.elementFromPoint(event.clientX, event.clientY);
			if (!under || under.closest('button') !== button) return;
			lastPointerAction = performance.now();
			activate(button);
		});
		// "click" yalnızca klavyeyle seçimde (detail 0) kullanılır; dokunuşun ikinci kez sayılması önlenir.
		container.addEventListener('click', (event) => {
			const button = event.target.closest('button');
			if (button && event.detail === 0 && performance.now() - lastPointerAction > 800) activate(button);
		});
	}

	// ---------------------------------------------------------------- Büyük harita
	let mapView = null;
	let mapDirty = true;
	// Haritaya dokunulan yere GPS hedefi koyar; hedefin yakınına dokunmak siler.
	const mapTaps = new Map();
	mapCanvas.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		mapTaps.set(event.pointerId, toStage(event.clientX, event.clientY));
	});
	mapCanvas.addEventListener('pointercancel', (event) => mapTaps.delete(event.pointerId));
	mapCanvas.addEventListener('pointerup', (event) => {
		const from = mapTaps.get(event.pointerId);
		mapTaps.delete(event.pointerId);
		if (!from || !mapView || session.flow !== 'map') return;
		const p = toStage(event.clientX, event.clientY);
		if (Math.hypot(p.x - from.x, p.y - from.y) > screen.height * 0.05) return;
		const ratio = mapCanvas.width / screen.width;
		const world = window.ViceMap.toWorld(mapView, p.x * ratio, p.y * ratio);
		if (!window.ViceMap.inCity(world)) return;
		session.toggleWaypoint(world.x, world.y);
		mapDirty = true;
		reportPending = true;
	});

	function drawMapScreen(now) {
		// Polis ışıkları yanıp söndüğü için harita saniyede birkaç kez yenilenir.
		if (!mapDirty && now - lastMini < 250) return;
		lastMini = now;
		mapDirty = false;
		const ratio = Math.min(window.devicePixelRatio || 1, 2);
		const width = Math.round(screen.width * ratio);
		const height = Math.round(screen.height * ratio);
		if (mapCanvas.width !== width || mapCanvas.height !== height) {
			mapCanvas.width = width;
			mapCanvas.height = height;
		}
		const view = window.ViceMap.drawFull(mapCanvas.getContext('2d'), width, height, session.mapState());
		view.points = (x, y) => devicePoint(x / ratio, y / ratio);
		mapView = view;
		$('b-clear').hidden = !session.waypoint;
		setText($('map-info'), session.waypoint ? session.gpsText() : 'Haritada bir yere dokun: GPS hedefi koy');
		setStyle(mapScreen, { fontSize: px(Math.max(screen.height / 720, 0.55) * 22) });
	}

	// ---------------------------------------------------------------- Sahne
	const menuCar = L.createCar(L.City.vehicleSpawn());
	const menuHero = L.createHero({ x: -560, y: -1830, z: 0, yaw: 235 });

	function scene(time) {
		if (!session.hero) {
			const yaw = 52 + Math.sin(time * 0.11) * 14;
			const view = L.followCamera({ x: menuCar.x, y: menuCar.y, z: 135 }, yaw, -1, 820, -250, session.world);
			return { view: { ...view, fov: 74 }, time, car: menuCar, hero: menuHero, markers: [] };
		}
		const view = session.view();
		const router = session.router;
		return {
			view,
			time,
			signalTime: session.time,
			car: session.car,
			hero: session.inCar ? null : session.hero,
			insideCar: view.insideCar,
			braking: session.inCar && (router.held('brake') || router.held('handbrake') || session.keys.has('KeyS') || session.keys.has('Space')),
			markers: session.markers(),
			civils: session.traffic.cars,
			police: session.police.cars,
			peds: session.traffic.peds,
		};
	}

	// ---------------------------------------------------------------- Döngü ve ana uygulama köprüsü
	let last = performance.now();
	let windowTime = 0;
	let windowFrames = 0;
	let goodWindows = 0;
	let reports = 0;

	// Kare hızı düşükse önce çözünürlük, sonra trafik ve yaya sayısı kademeli azaltılır; rahatsa geri yükseltilir.
	function measure(seconds) {
		if (session.flow !== 'playing' || seconds > 0.5) return;
		windowTime += seconds;
		windowFrames++;
		if (windowTime < 3) return;
		averageFps = Math.round(windowFrames / windowTime);
		const traffic = session.traffic;
		if (reports++ % 3 === 0) {
			const drawn = renderer.drawn || { civils: 0, police: 0, peds: 0 };
			log(`Perf fps=${averageFps} scale=${quality.toFixed(2)} canvas=${canvas.width}x${canvas.height} density=${traffic.level} drawn=${drawn.civils}/${drawn.police}/${drawn.peds}`);
		}
		goodWindows = averageFps >= 50 ? goodWindows + 1 : 0;
		let next = quality;
		let density = traffic.level;
		if (averageFps < 30) {
			if (quality > 0.66) next = quality * 0.85;
			else if (density > 0) density--;
			else next = Math.max(0.5, quality * 0.85);
		} else if (goodWindows >= 3) {
			if (density < 2) density++;
			else if (quality < 1) next = Math.min(1, quality * 1.1);
			else if (density < 3 && averageFps >= 57) density++;
		}
		if (next !== quality) {
			quality = next;
			goodWindows = 0;
			renderer.resize(screen.width, screen.height, Math.min(window.devicePixelRatio || 1, MaxPixelRatio) * quality);
		}
		if (density !== traffic.level) {
			traffic.setDensity(density);
			goodWindows = 0;
			log(`Density level=${traffic.level} fps=${averageFps}`);
		}
		windowTime = 0;
		windowFrames = 0;
	}

	function frame(now) {
		if (failed) return;
		requestAnimationFrame(frame);
		const seconds = Math.max((now - last) / 1000, 0);
		last = now;
		// Fizik küçük adımlarla ilerlediği için yavaş cihazda oyun ağır çekime düşmez.
		session.update(Math.min(seconds, 0.25));
		playSounds();
		syncMenu();
		// Çözünürlük değişikliği tuvali siler; aynı karede yeniden çizilsin diye ölçüm çizimden öncedir.
		measure(seconds);
		if (session.flow === 'map') drawMapScreen(now);
		else renderer.draw(scene(now / 1000));
		if (session.flow === 'playing') updateHud();
		reportLayout();
	}

	canvas.addEventListener('webglcontextlost', (event) => {
		event.preventDefault();
		log('ContextLost');
	});
	canvas.addEventListener('webglcontextrestored', () => {
		renderer.identity = null;
		renderer.init();
		log('ContextRestored');
	});

	function background() {
		soundAllowed = false;
		sleepSound();
		session.onBackground();
		syncMenu();
	}
	function foreground() {
		soundAllowed = true;
		wakeSound();
	}
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) background();
		else foreground();
	});
	window.addEventListener('pagehide', background);
	window.addEventListener('resize', layout);

	window.ViceGame = {
		version: Version,
		session,
		// Android geri tuşu: false dönerse uygulama kapanır.
		onBack() {
			const handled = session.back();
			syncMenu();
			return handled;
		},
		onHostPause: background,
		onHostResume: foreground,
		sound: () => sound,
		settings,
		drawn: () => renderer.drawn,
	};

	layout();
	syncMenu();
	log(`Ready version=${Version} pieces=${session.pieces.length} size=${screen.width}x${screen.height} ratio=${window.devicePixelRatio}`);
	// Android uygulamasında ses dokunuş beklemeden başlayabilir.
	if (native) wakeSound();
	requestAnimationFrame(frame);
})();
