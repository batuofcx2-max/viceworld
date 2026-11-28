// Tarayıcı katmanı: ekran yerleşimi, dokunma olayları, HUD, menüler ve oyun döngüsü.
(function () {
	'use strict';
	const L = window.ViceLogic;
	const Version = '0.1.0';
	const SaveKey = 'viceworld.save.slot1';
	const MaxPixelRatio = 1.75;

	const $ = (id) => document.getElementById(id);
	const stage = $('stage');
	const canvas = $('view');
	const hud = $('hud');
	const touch = $('touch');
	const menu = $('menu');
	const fatal = $('fatal');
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

	let session;
	let renderer;
	try {
		session = new window.ViceSession.GameSession({ missions: window.ViceMissions, storage, log });
		renderer = new window.ViceRender.Renderer(canvas, session.pieces, L.City);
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
		reportPending = false;
		if (shown === 'playing') {
			const router = session.router;
			const stick = { x: 260 * router.scale, y: router.height - 250 * router.scale };
			const parts = L.buttonNames.map((name) => {
				const c = router.center(name);
				return `${name}=${devicePoint(c.x, c.y)}`;
			});
			log(`Controls stick=${devicePoint(stick.x, stick.y)} radius=${Math.round(router.stickRadius * (window.devicePixelRatio || 1))} ${parts.join(' ')}`);
		} else if (shown) {
			const ratio = window.devicePixelRatio || 1;
			const parts = Array.from(menu.querySelectorAll('button'))
				.filter((button) => !button.hidden)
				.map((button) => {
					const r = button.getBoundingClientRect();
					return `${button.dataset.action}=${Math.round((r.left + r.width / 2) * ratio)},${Math.round((r.top + r.height / 2) * ratio)}`;
				});
			log(`MenuButtons ${shown} ${parts.join(' ')}`);
		}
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
		if (session.flow !== 'playing') return;
		session.keyDown(event.code);
		if (event.code === 'Space') event.preventDefault();
	});
	window.addEventListener('keyup', (event) => session.keyUp(event.code));

	// ---------------------------------------------------------------- HUD
	const captions = { pause: 'II', jump: 'ZIPLA', sprint: 'KOŞ', interact: 'ETKİLEŞİM', gas: 'GAZ', brake: 'FREN', handbrake: 'EL FR.', camera: 'KAMERA', exit: 'İN' };
	const buttons = {};
	for (const name of L.buttonNames) {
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
	function updateHud() {
		const router = session.router;
		const state = session.hud();
		const s = router.scale;
		const t = L.clamp(screen.height / 720, 0.55, 1.5);

		for (const name of L.buttonNames) {
			const element = buttons[name];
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

		const mission = $('mission');
		const pause = router.center('pause');
		const missionLeft = pause.x + 80 * s;
		setStyle(mission, { left: px(missionLeft), top: px(24 * s), maxWidth: px(Math.min(screen.width * 0.47, 640 * t)), fontSize: px(22 * t) });
		setText($('m-title'), state.title);
		setText($('m-objective'), state.objective);
		setText($('m-detail'), state.detail);

		setStyle($('money'), { right: px(40 * s), top: px(30 * s), fontSize: px(36 * t) });
		setText($('money'), state.money);
		setStyle($('speed'), { right: px(40 * s), top: px(30 * s + 46 * t), fontSize: px(42 * t) });
		setText($('speed'), state.inCar ? `${state.speed} KM/H` : '');

		const toast = $('toast');
		setHidden(toast, !state.toast);
		if (state.toast) {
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

	function showMenu(kind) {
		const main = kind === 'main';
		menu.classList.toggle('pause', !main);
		const visible = {
			continue: main && session.hasSave(),
			new: main,
			resume: !main,
			save: !main,
			main: !main,
			quit: main && !!native,
		};
		for (const button of menu.querySelectorAll('button')) button.hidden = !visible[button.dataset.action];
		$('b-continue').classList.toggle('primary', true);
		$('b-new').classList.toggle('primary', !visible.continue);
		confirmNew = false;
		setText($('b-new'), 'YENİ OYUN');
		setText($('menu-heading'), main ? 'VICE WORLD MOBILE' : 'DURAKLATILDI');
		setText($('menu-sub'), main ? 'Porto Mercan  |  Aşama 1 · hafif Android sürümü' : '');
		setText($('menu-help'), main
			? 'Sol parmak: yürü / direksiyon  ·  Sağ parmak: etrafa bak  ·  Arabaya yaklaşınca BİN'
			: (averageFps ? `Son ölçülen hız: ${averageFps} FPS` : ''));
		setText($('menu-version'), `Sürüm ${native && native.version ? native.version() : Version} · özgün evren · Unreal sürümü değil`);
		note(main ? '' : session.pauseSaved ? 'Otomatik kaydedildi.' : 'Kayıt başarısız!');
	}

	function syncMenu() {
		const wanted = session.flow === 'menu' ? 'main' : session.flow === 'paused' ? 'pause' : 'playing';
		if (wanted === shown) return;
		shown = wanted;
		const playing = wanted === 'playing';
		menu.hidden = playing;
		hud.hidden = !playing;
		touch.hidden = !playing;
		if (!playing) showMenu(wanted);
		if (wanted === 'main') log(`MainMenuShown hasSave=${session.hasSave() ? 1 : 0}`);
		if (playing) updateHud();
		lastInteraction = '';
		reportPending = true;
	}

	function activate(button) {
		const action = button.dataset.action;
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
	menu.addEventListener('pointerdown', (event) => {
		const button = event.target.closest('button');
		if (button) pressed.set(event.pointerId, button);
	});
	menu.addEventListener('pointercancel', (event) => pressed.delete(event.pointerId));
	menu.addEventListener('pointerup', (event) => {
		const button = pressed.get(event.pointerId);
		pressed.delete(event.pointerId);
		if (!button || button.hidden) return;
		const under = document.elementFromPoint(event.clientX, event.clientY);
		if (!under || under.closest('button') !== button) return;
		lastPointerAction = performance.now();
		activate(button);
	});
	// "click" yalnızca klavyeyle seçimde (detail 0) kullanılır; dokunuşun ikinci kez sayılması önlenir.
	menu.addEventListener('click', (event) => {
		const button = event.target.closest('button');
		if (button && event.detail === 0 && performance.now() - lastPointerAction > 800) activate(button);
	});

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
			car: session.car,
			hero: session.inCar ? null : session.hero,
			insideCar: view.insideCar,
			braking: session.inCar && (router.held('brake') || router.held('handbrake') || session.keys.has('KeyS') || session.keys.has('Space')),
			markers: session.markers(),
		};
	}

	// ---------------------------------------------------------------- Döngü ve ana uygulama köprüsü
	let last = performance.now();
	let windowTime = 0;
	let windowFrames = 0;
	let goodWindows = 0;
	let reports = 0;

	// Kare hızı düşükse çözünürlük kademeli azaltılır, rahatsa geri yükseltilir.
	function measure(seconds) {
		if (session.flow !== 'playing' || seconds > 0.5) return;
		windowTime += seconds;
		windowFrames++;
		if (windowTime < 3) return;
		averageFps = Math.round(windowFrames / windowTime);
		if (reports++ % 3 === 0) log(`Perf fps=${averageFps} scale=${quality.toFixed(2)} canvas=${canvas.width}x${canvas.height}`);
		goodWindows = averageFps >= 55 ? goodWindows + 1 : 0;
		let next = quality;
		if (averageFps < 32) next = Math.max(0.5, quality * 0.85);
		else if (goodWindows >= 3) next = Math.min(1, quality * 1.1);
		if (next !== quality) {
			quality = next;
			goodWindows = 0;
			renderer.resize(screen.width, screen.height, Math.min(window.devicePixelRatio || 1, MaxPixelRatio) * quality);
		}
		windowTime = 0;
		windowFrames = 0;
	}

	function frame(now) {
		if (failed) return;
		requestAnimationFrame(frame);
		const seconds = Math.max((now - last) / 1000, 0);
		last = now;
		session.update(Math.min(seconds, 0.1));
		syncMenu();
		// Çözünürlük değişikliği tuvali siler; aynı karede yeniden çizilsin diye ölçüm çizimden öncedir.
		measure(seconds);
		renderer.draw(scene(now / 1000));
		if (session.flow === 'playing') updateHud();
		reportLayout();
	}

	canvas.addEventListener('webglcontextlost', (event) => {
		event.preventDefault();
		log('ContextLost');
	});
	canvas.addEventListener('webglcontextrestored', () => {
		renderer.init();
		log('ContextRestored');
	});

	function background() {
		session.onBackground();
		syncMenu();
	}
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) background();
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
	};

	layout();
	syncMenu();
	log(`Ready version=${Version} pieces=${session.pieces.length} size=${screen.width}x${screen.height} ratio=${window.devicePixelRatio}`);
	requestAnimationFrame(frame);
})();
