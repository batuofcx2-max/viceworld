// Oyun oturumu: menü akışı, etkileşimler, araca binme, görevler, trafik, polis, GPS, kamera ve kayıt.
// Unreal sürümündeki VicePlayerController davranışının karşılığıdır. Tarayıcıdan bağımsızdır.
(function (root) {
	'use strict';
	const isNode = typeof module !== 'undefined' && module.exports;
	const L = isNode ? require('./logic.js') : root.ViceLogic;
	const R = isNode ? require('./roads.js') : root.ViceRoads;
	const T = isNode ? require('./traffic.js') : root.ViceTraffic;
	const P = isNode ? require('./police.js') : root.VicePolice;

	const CitySeed = 2026;
	const MissionReach = { foot: 400, car: 600 };
	const AutosaveSeconds = 60;
	const LookDegreesPerRefUnit = 0.16;
	const CameraModes = 2; // 0: takip, 1: sürücü
	const PhysicsStep = 1 / 60;
	const PlayerCarMass = 1500;
	const WaypointReach = 700;
	const NavPeriod = 0.4;
	const NpcReportPeriod = 5;
	const StepLength = 135; // bir ayak sesine düşen yol

	const dist2d = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
	const lerp = (a, b, t) => a + (b - a) * t;
	const formatMoney = (value) => '$ ' + String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
	const formatDistance = (cm) => {
		const meters = Math.round(cm / 100);
		return meters >= 1000 ? (meters / 1000).toFixed(1).replace('.', ',') + ' km' : meters + ' m';
	};
	const stars = (level) => '★'.repeat(level);

	class GameSession {
		// storage: { load(): string|null, save(text): boolean }
		// seed: trafik ve polis için sabit rastgelelik (sınamalarda). npc/police: kapatmak için false.
		constructor({ missions, storage, log = () => {}, seed, npc = true, police = true }) {
			this.log = log;
			this.storage = storage;
			this.seed = seed;
			this.pieces = L.City.generate(CitySeed).concat(R.placePieces());
			this.world = L.makeWorld(this.pieces);
			this.limits = L.City.limits();
			const parsed = L.parseMissions(missions);
			this.book = new L.MissionBook();
			this.error = parsed.error || this.book.load(parsed.defs);
			this.router = new L.TouchRouter();
			this.traffic = new T.TrafficSystem({ world: this.world, limits: this.limits });
			this.police = new P.PoliceSystem({ world: this.world, limits: this.limits });
			this.traffic.enabled = npc;
			this.police.enabled = npc && police;
			this.keys = new Set();
			this.tapped = new Set();
			this.events = []; // ses ve ekran için: oyun katmanı her karede boşaltır
			this.flow = 'menu';
			this.clearSession();
		}

		clearSession() {
			this.hero = null;
			this.car = null;
			this.inCar = false;
			this.money = 0;
			this.sprint = false;
			this.interaction = null;
			this.autosave = 0;
			this.toast = null;
			this.banner = null;
			this.camera = null;
			this.time = 0;
			this.waypoint = null;
			this.route = null;
			this.navTimer = 0;
			this.npcReport = 0;
			this.level = 0;
			this.pending = [];
			this.traffic.reset();
			this.police.reset(0);
			this.router.releaseAll();
			this.router.mode = 'foot';
		}

		showToast(text, seconds) {
			this.toast = { text, seconds };
		}

		emit(event) {
			this.events.push(event);
			if (this.events.length > 60) this.events.shift();
		}

		// ---- Klavye (masaüstü denemesi) ----
		keyDown(code) {
			if (!this.keys.has(code)) this.tapped.add(code);
			this.keys.add(code);
		}

		keyUp(code) {
			this.keys.delete(code);
		}

		takeKey(code) {
			return this.tapped.delete(code);
		}

		// ---- Kayıt ----
		hasSave() {
			try {
				return !!this.storage.load();
			} catch (error) {
				return false;
			}
		}

		readSave() {
			let text;
			try {
				text = this.storage.load();
			} catch (error) {
				return { error: 'Kayıt okunamadı.' };
			}
			if (!text) return { error: 'Kayıt bulunamadı.' };
			let data;
			try {
				data = JSON.parse(text);
			} catch (error) {
				return { error: 'Kayıt dosyası bozuk, yüklenemedi.' };
			}
			const status = L.sanitizeSave(data, this.limits);
			if (status === 'incompatible') return { error: 'Bu kayıt farklı bir sürüme ait, yüklenemedi.' };
			return { data, repaired: status === 'repaired' };
		}

		snapshot() {
			const yaw = this.inCar ? this.car.yaw : this.camera.yaw;
			const player = this.inCar ? { x: this.car.x, y: this.car.y, z: 0, yaw } : { x: this.hero.x, y: this.hero.y, z: this.hero.z, yaw };
			return {
				version: L.Save.version,
				money: this.money,
				player,
				vehicle: { x: this.car.x, y: this.car.y, z: 0, yaw: this.car.yaw },
				hasVehicle: true,
				inVehicle: this.inCar,
				missions: this.book.export(),
				wanted: this.police.heat,
				waypoint: this.waypoint ? { x: this.waypoint.x, y: this.waypoint.y } : null,
			};
		}

		save() {
			if (this.flow === 'menu' || !this.hero) return false;
			this.autosave = 0;
			let ok = false;
			try {
				ok = this.storage.save(JSON.stringify(this.snapshot())) !== false;
			} catch (error) {
				ok = false;
			}
			if (ok) this.log(`Saved money=${this.money} inCar=${this.inCar ? 1 : 0} car=${Math.round(this.car.x)},${Math.round(this.car.y)} player=${Math.round(this.hero.x)},${Math.round(this.hero.y)} wanted=${this.police.level}`);
			else this.showToast('Kayıt başarısız!', 3);
			return ok;
		}

		// ---- Oyun akışı ----
		newGame() {
			if (this.error) return false;
			this.book.reset();
			this.startSession({ money: 0, player: L.City.playerSpawn(), vehicle: L.City.vehicleSpawn(), inVehicle: false });
			this.showToast("Porto Mercan'a hoş geldin. Sarı işarete git.", 5);
			this.log('SessionStarted continue=0 money=0');
			this.save();
			return true;
		}

		continueGame() {
			if (this.error) return { ok: false, note: this.error };
			const result = this.readSave();
			if (!result.data) return { ok: false, note: result.error };
			const data = result.data;
			this.book.import(data.missions);
			this.startSession({
				money: data.money,
				player: data.player,
				vehicle: data.hasVehicle ? data.vehicle : L.City.vehicleSpawn(),
				inVehicle: data.inVehicle,
				wanted: data.wanted || 0,
				waypoint: data.waypoint || null,
			});
			const note = result.repaired ? 'Kayıttaki hatalı veriler onarıldı.' : 'Kayıt yüklendi.';
			this.showToast(note, 5);
			this.log(`SessionStarted continue=1 money=${this.money} x=${Math.round(data.player.x)} y=${Math.round(data.player.y)}`);
			return { ok: true, note };
		}

		startSession({ money, player, vehicle, inVehicle, wanted = 0, waypoint = null }) {
			this.clearSession();
			// Araçta kaydedildiyse karakter güvenli noktada oluşturulup hemen araca bindirilir.
			const pose = inVehicle ? L.City.playerSpawn() : player;
			this.money = money;
			this.hero = L.createHero(pose);
			this.car = L.createCar(vehicle);
			this.camera = {
				yaw: pose.yaw, pitch: -10, lookYaw: 0, lookPitch: 0, lookIdle: 10, followYaw: this.car.yaw, mode: 0,
				x: this.hero.x, y: this.hero.y, z: this.hero.z,
			};
			this.flow = 'playing';
			if (inVehicle) this.enterVehicle();
			if (inVehicle) Object.assign(this.camera, { x: this.car.x, y: this.car.y, yaw: this.car.yaw });
			const seed = this.seed !== undefined ? this.seed : (Date.now() % 2147483000) + 1;
			this.traffic.reset(seed);
			this.police.reset(wanted, seed + 1);
			this.level = this.police.level;
			this.waypoint = waypoint ? { x: waypoint.x, y: waypoint.y } : null;
			this.traffic.populate(this.trafficContext());
			this.reportNpc();
			this.updateNavigation(0, true);
		}

		pause() {
			if (this.flow !== 'playing') return false;
			this.flow = 'paused';
			this.router.releaseAll();
			this.keys.clear();
			this.tapped.clear();
			this.log('Paused');
			this.pauseSaved = this.save();
			return true;
		}

		resume() {
			if (this.flow !== 'paused') return false;
			this.flow = 'playing';
			this.router.releaseAll();
			this.log('Resumed');
			return true;
		}

		// Harita açıkken oyun durur; kapanınca önceki duruma dönülür.
		openMap() {
			if (this.flow !== 'playing' && this.flow !== 'paused') return false;
			this.mapReturn = this.flow;
			this.flow = 'map';
			this.router.releaseAll();
			this.keys.clear();
			this.tapped.clear();
			this.log('MapOpened');
			return true;
		}

		closeMap() {
			if (this.flow !== 'map') return false;
			this.flow = this.mapReturn || 'playing';
			this.router.releaseAll();
			this.log('MapClosed');
			this.pauseSaved = this.save();
			return true;
		}

		toMainMenu() {
			if (this.flow === 'menu') return true;
			if (!this.save()) return false;
			this.flow = 'menu';
			this.clearSession();
			this.log('SessionEnded');
			return true;
		}

		// Android geri tuşu / Esc. false: uygulama kapanabilir.
		back() {
			if (this.flow === 'map') return this.closeMap();
			if (this.flow === 'playing') return this.pause();
			if (this.flow === 'paused') return this.resume();
			return false;
		}

		// Uygulama arka plana alındığında.
		onBackground() {
			if (this.flow === 'map') this.closeMap();
			if (this.flow === 'playing') this.pause();
			else if (this.flow === 'paused') this.save();
		}

		// ---- Kare güncellemesi ----
		update(dt) {
			if (this.flow === 'playing') {
				if (this.toast) {
					this.toast.seconds -= dt;
					if (this.toast.seconds <= 0) this.toast = null;
				}
				if (this.banner) {
					this.banner.seconds -= dt;
					if (this.banner.seconds <= 0) this.banner = null;
				}
			}
			if (this.flow !== 'playing') return;
			const router = this.router;
			if (router.consume('pause')) {
				this.pause();
				return;
			}
			if (router.consume('map') | this.takeKey('KeyM')) {
				this.openMap();
				return;
			}
			router.setMode(this.inCar ? 'car' : 'foot');
			this.updateInteraction();
			router.setInteractAvailable(!!this.interaction);
			if (router.consume('interact') | this.takeKey('KeyE')) this.performInteraction();

			const controls = this.readControls();
			const steps = Math.max(1, Math.ceil(dt / PhysicsStep - 1e-6));
			for (let i = 0; i < steps; i++) {
				this.stepWorld(dt / steps, controls, i === 0);
				// Yakalanınca bu karede fizik durur.
				if (this.handleWorldEvents()) break;
			}
			if (controls.exit) this.tryExitVehicle();

			this.updateMissions(dt);
			this.updateNavigation(dt);
			this.npcReport += dt;
			if (this.npcReport >= NpcReportPeriod) this.reportNpc();
			this.autosave += dt;
			if (this.autosave >= AutosaveSeconds) this.save();
			this.updateCamera(dt);
			this.updateInteraction();
			router.setInteractAvailable(!!this.interaction);
			this.tapped.clear();
		}

		reportNpc() {
			this.npcReport = 0;
			this.log(`Npc cars=${this.traffic.cars.length} peds=${this.traffic.peds.length} police=${this.police.cars.length} level=${this.traffic.level}`);
		}

		lookDegreesPerPixel() {
			return LookDegreesPerRefUnit / Math.max(this.router.scale, 0.1);
		}

		axis(positive, negative) {
			return (this.keys.has(positive) ? 1 : 0) - (this.keys.has(negative) ? 1 : 0);
		}

		// Karede bir kez okunan denetimler.
		readControls() {
			const router = this.router;
			const look = router.consumeLook();
			const degrees = this.lookDegreesPerPixel();
			if (!this.inCar) {
				this.camera.yaw = L.wrapDeg(this.camera.yaw + look.x * degrees);
				this.camera.pitch = L.clamp(this.camera.pitch - look.y * degrees, -65, 40);
				if (router.consume('sprint')) this.sprint = !this.sprint;
				return { jump: !!(router.consume('jump') | this.takeKey('Space')), exit: false };
			}
			if (look.x !== 0 || look.y !== 0) {
				this.camera.lookIdle = 0;
				this.camera.lookYaw = L.wrapDeg(this.camera.lookYaw + look.x * degrees);
				this.camera.lookPitch = L.clamp(this.camera.lookPitch - look.y * degrees, -30, 22);
			}
			if (router.consume('camera') | this.takeKey('KeyC')) this.camera.mode = (this.camera.mode + 1) % CameraModes;
			return { jump: false, exit: !!(router.consume('exit') | this.takeKey('KeyF')) };
		}

		// Tüm hareketli şeyleri kısa bir adım ilerletir.
		stepWorld(h, controls, first) {
			this.time += h;
			if (this.inCar) this.driveVehicle(h);
			else this.walk(h, first && controls.jump);
			this.traffic.step(h, this.trafficContext());
			this.police.step(h, this.policeContext());
			this.resolveCollisions();
		}

		walk(h, jump) {
			const router = this.router;
			const stick = router.moveAxis();
			const hero = this.hero;
			const grounded = hero.onGround;
			const paces = Math.floor(hero.stride / StepLength);
			L.stepHero(hero, {
				moveX: stick.x + this.axis('KeyD', 'KeyA'),
				moveY: stick.y + this.axis('KeyW', 'KeyS'),
				sprint: this.sprint || this.keys.has('ShiftLeft'),
				jump,
			}, this.camera.yaw, h, this.world, this.limits, this.vehicleObstacles(hero));
			if (jump && grounded) this.emit({ type: 'jump' });
			if (hero.onGround && Math.floor(hero.stride / StepLength) > paces) this.emit({ type: 'step', speed: Math.hypot(hero.vx, hero.vy) });
		}

		driveVehicle(h) {
			const router = this.router;
			const before = Math.hypot(this.car.vx, this.car.vy);
			const hit = L.stepCar(this.car, {
				throttle: router.held('gas') || this.keys.has('KeyW') ? 1 : 0,
				brake: router.held('brake') || this.keys.has('KeyS') ? 1 : 0,
				steer: router.steerAxis() + this.axis('KeyD', 'KeyA'),
				handbrake: router.held('handbrake') || this.keys.has('Space'),
			}, h, this.world, this.limits);
			const lost = before - Math.hypot(this.car.vx, this.car.vy);
			if (hit && lost > 150) this.emit({ type: 'collision', impact: lost, distance: 0 });
			this.hero.x = this.car.x;
			this.hero.y = this.car.y;
			this.hero.z = 0;
		}

		// Yaya karakterin içinden geçemeyeceği araçlar.
		vehicleObstacles(center) {
			const out = L.carObstacles(this.car);
			for (const body of this.otherVehicles()) {
				if (Math.abs(body.x - center.x) < 700 && Math.abs(body.y - center.y) < 700) out.push(...L.carObstacles(body));
			}
			return out;
		}

		otherVehicles() {
			return this.traffic.cars.concat(this.police.cars.map((u) => u.car));
		}

		view2d() {
			const here = this.avatar();
			const yaw = L.toRad(this.viewYaw());
			return { x: here.x, y: here.y, fx: Math.cos(yaw), fy: Math.sin(yaw) };
		}

		trafficContext() {
			const here = this.avatar();
			const wrap = (body, tag) => ({ x: body.x, y: body.y, yaw: body.yaw, vx: body.vx, vy: body.vy, tag });
			return {
				time: this.time,
				player: { x: here.x, y: here.y },
				view: this.view2d(),
				hero: this.inCar ? null : this.hero,
				others: [wrap(this.car, this.inCar ? 'player' : 'parked')].concat(this.police.cars.map((u) => wrap(u.car, 'police'))),
				events: this.pending,
			};
		}

		policeContext() {
			const here = this.avatar();
			const vehicles = [this.car].concat(this.otherVehicles());
			return {
				player: { x: here.x, y: here.y, vx: here.vx, vy: here.vy, speed: Math.hypot(here.vx, here.vy), inCar: this.inCar },
				view: this.view2d(),
				vehicles,
				blocked: (x, y, radius) => vehicles.concat(this.police.cars.map((u) => u.car)).some((v) => Math.hypot(v.x - x, v.y - y) < radius),
				clear: (x, y, radius) => this.traffic.clearAround(x, y, radius),
				events: this.pending,
			};
		}

		// Araçlar arası temaslar; oyuncunun hatası olan çarpışmalar suç sayılır.
		resolveCollisions() {
			const nudge = (car) => (rate) => (car.yaw = L.wrapDeg(car.yaw + L.clamp(rate * 0.05, -6, 6)));
			const items = [{ body: this.car, mass: PlayerCarMass, tag: this.inCar ? 'player' : 'parked', spin: nudge(this.car) }];
			for (const car of this.traffic.cars) {
				const item = { body: car, mass: T.Traffic.mass, tag: car.mode === 'drive' ? 'civil' : 'wreck', ref: car, rate: 0 };
				item.spin = (rate) => (item.rate = rate);
				items.push(item);
			}
			for (const unit of this.police.cars) {
				items.push({ body: unit.car, mass: unit.mode === 'block' ? P.Police.blockMass : P.Police.mass, tag: 'police', ref: unit, spin: nudge(unit.car) });
			}
			for (const hit of T.collide(items)) {
				const { a, b } = hit;
				for (const [item, other] of [[a, b], [b, a]]) {
					if (!item.ref || item.tag === 'police') continue;
					// Kurallı iki trafik aracının hafif teması sürüşü bozmaz; duran enkaza yaslanmak onu uyandırmaz.
					const disturbed = item.tag === 'wreck' ? hit.impact > 60 : other.tag !== 'civil' || hit.impact > 250;
					if (disturbed) this.traffic.knock(item.ref, item.rate);
				}
				const mine = a.tag === 'player' ? { approach: hit.approachA, other: b } : b.tag === 'player' ? { approach: hit.approachB, other: a } : null;
				const here = this.avatar();
				if (hit.impact > 220) this.emit({ type: 'collision', impact: hit.impact, distance: mine ? 0 : dist2d(here.x, here.y, hit.x, hit.y) });
				if (!mine) continue;
				const { approach, other } = mine;
				let result = null;
				if (other.tag === 'police' && approach > 300) result = this.police.crime('police', hit, `police:${other.ref.id}`);
				else if (other.ref && approach > 500) result = this.police.crime(approach > 1500 ? 'hardRam' : 'ram', hit, `car:${other.ref.id}`);
				if (result) this.pending.push({ type: 'crime', ...result });
			}
		}

		// Trafik ve polis olaylarını uygular. Yakalanma olduysa true döner.
		handleWorldEvents() {
			let arrested = false;
			const here = this.avatar();
			const queue = this.pending.splice(0);
			for (let i = 0; i < queue.length; i++) {
				const event = queue[i];
				if (event.x !== undefined) event.distance = dist2d(here.x, here.y, event.x, event.y);
				if (event.type === 'pedHit' && event.byPlayer) {
					const result = this.police.crime('ped', event, `ped:${event.id}`);
					if (result) queue.push({ type: 'crime', ...result });
				} else if (event.type === 'crime') {
					this.log(`Crime type=${event.kind} level=${event.level}`);
					if (event.level > event.before) this.showToast(`${event.text}! Aranıyorsun ${stars(event.level)}`, 3);
				} else if (event.type === 'escaped') {
					this.showToast(event.safe ? 'Güvenli evde izini kaybettirdin.' : 'Polisten kurtuldun.', 4);
					this.log(`Escaped safe=${event.safe ? 1 : 0}`);
					this.save();
				} else if (event.type === 'roadblock') {
					this.showToast('İleride barikat!', 3);
					this.log(`Roadblock x=${Math.round(event.x)} y=${Math.round(event.y)}`);
				} else if (event.type === 'arrest') {
					this.arrestPlayer(event.level);
					arrested = true;
				}
				this.emit(event);
				if (arrested) break;
			}
			if (this.police.level !== this.level) {
				if (this.police.level > this.level) this.emit({ type: 'wanted', level: this.police.level });
				this.level = this.police.level;
				this.log(`Wanted level=${this.level}`);
			}
			return arrested;
		}

		// Yakalanma: ceza, etkin görevin iptali ve karakol önünde yeniden başlama.
		arrestPlayer(level) {
			const fine = Math.min(this.money, P.Police.fine * level);
			this.money -= fine;
			const failed = this.book.abort();
			this.police.arrested();
			this.level = 0;
			const station = R.Places.station;
			this.traffic.clearAround(station.car.x, station.car.y, 2500);
			this.inCar = false;
			this.sprint = false;
			this.hero = L.createHero(station.player);
			this.car = L.createCar(station.car);
			Object.assign(this.camera, { yaw: station.player.yaw, pitch: -10, x: this.hero.x, y: this.hero.y, z: 0, followYaw: this.car.yaw, lookYaw: 0, lookPitch: 0 });
			this.router.releaseAll();
			this.router.setMode('foot');
			this.pending = [];
			this.banner = { text: 'YAKALANDIN', detail: fine > 0 ? `Ceza: ${formatMoney(fine)}` : 'Uyarıyla bırakıldın', seconds: 3.5 };
			this.showToast(failed ? 'Görev iptal oldu. Karakolun önündesin.' : 'Karakolun önündesin.', 7);
			this.log(`Arrested level=${level} fine=${fine} money=${this.money}${failed ? ' mission=' + failed : ''}`);
			this.updateNavigation(0, true);
			this.save();
		}

		avatar() {
			return this.inCar ? this.car : this.hero;
		}

		updateInteraction() {
			this.interaction = null;
			if (!this.hero) return;
			const here = this.avatar();
			const reach = this.inCar ? MissionReach.car : MissionReach.foot;
			for (const def of this.book.defs) {
				if (this.book.canStart(def.id) && dist2d(here.x, here.y, def.startX, def.startY) <= reach) {
					this.interaction = { type: 'start', label: 'BAŞLA', id: def.id };
					return;
				}
			}
			if (!this.inCar && dist2d(here.x, here.y, this.car.x, this.car.y) <= L.Car.reach) {
				this.interaction = { type: 'enter', label: 'BİN' };
			}
		}

		performInteraction() {
			const action = this.interaction;
			if (!action) return;
			if (action.type === 'start' && this.book.start(action.id)) {
				this.showToast(`Görev başladı: ${this.book.def(action.id).title}`, 3);
				this.log(`MissionStarted id=${action.id}`);
				this.emit({ type: 'missionStart' });
				this.updateNavigation(0, true);
				this.save();
			} else if (action.type === 'enter') {
				this.enterVehicle();
			}
			this.interaction = null;
		}

		enterVehicle() {
			if (this.inCar || !this.hero) return;
			this.inCar = true;
			this.sprint = false;
			Object.assign(this.hero, { vx: 0, vy: 0, vz: 0, z: 0, onGround: true, x: this.car.x, y: this.car.y });
			this.camera.followYaw = this.car.yaw;
			this.camera.lookYaw = 0;
			this.camera.lookPitch = 0;
			this.router.setMode('car');
			this.emit({ type: 'door' });
			this.log('EnteredVehicle');
		}

		tryExitVehicle() {
			if (!this.inCar) return false;
			if (!L.canExit(L.speedKmh(this.car))) {
				this.showToast('Önce yavaşla', 2);
				return false;
			}
			const others = this.otherVehicles();
			const blocked = (x, y) => others.some((v) => L.carObstacles(v).some((c) => Math.hypot(c.x - x, c.y - y) < c.r + 36));
			const spot = L.findExitSpot(this.car, this.world, this.limits, blocked);
			if (!spot) {
				this.showToast('Burada inecek yer yok', 2);
				return false;
			}
			Object.assign(this.car, { vx: 0, vy: 0, steer: 0 });
			this.hero = L.createHero({ x: spot.x, y: spot.y, z: 0, yaw: this.car.yaw });
			this.inCar = false;
			Object.assign(this.camera, { yaw: this.car.yaw, pitch: -10, x: spot.x, y: spot.y, z: 0 });
			this.router.setMode('foot');
			this.emit({ type: 'door' });
			this.log('ExitedVehicle');
			return true;
		}

		updateMissions(dt) {
			const here = this.avatar();
			const result = this.book.update({ x: here.x, y: here.y, inVehicle: this.inCar }, dt);
			if (!result.event) return;
			if (result.event === 'objective') {
				this.showToast('Hedef tamamlandı', 2);
				this.log(`ObjectiveCompleted id=${result.id}`);
				this.emit({ type: 'objective' });
			} else if (result.event === 'completed') {
				this.money = L.addMoney(this.money, result.reward);
				this.showToast(`Görev tamamlandı! +$${result.reward}`, 4);
				this.log(`MissionCompleted id=${result.id} reward=${result.reward} money=${this.money}`);
				this.emit({ type: 'missionComplete' });
			} else {
				this.showToast('Süre doldu. Görev başarısız.', 4);
				this.log(`MissionFailed id=${result.id}`);
				this.emit({ type: 'missionFailed' });
			}
			this.updateNavigation(0, true);
			this.save();
		}

		// ---- GPS ----
		navTarget() {
			if (this.waypoint) return { x: this.waypoint.x, y: this.waypoint.y, kind: 'waypoint' };
			const goal = this.book.activeObjective();
			if (!goal) return null;
			if (goal.type === 'enter_vehicle') return this.inCar ? null : { x: this.car.x, y: this.car.y, kind: 'mission' };
			return { x: goal.x, y: goal.y, kind: 'mission' };
		}

		updateNavigation(dt, now) {
			if (!this.hero) {
				this.route = null;
				return;
			}
			const here = this.avatar();
			if (this.waypoint && !now && dist2d(here.x, here.y, this.waypoint.x, this.waypoint.y) <= WaypointReach) {
				this.waypoint = null;
				this.showToast('Hedefe vardın.', 3);
				this.log('WaypointReached');
				this.emit({ type: 'objective' });
				now = true;
			}
			this.navTimer -= dt;
			if (!now && this.navTimer > 0) return;
			this.navTimer = NavPeriod;
			const target = this.navTarget();
			if (!target) {
				this.route = null;
				return;
			}
			const found = R.route(here, target);
			this.route = { points: found.points, length: found.length, target, turn: R.nextTurn(found.points) };
		}

		// Haritada dokunulan yer: yakınındaki işaretlere, yoksa yola oturur. Aynı yere ikinci dokunuş siler.
		toggleWaypoint(x, y) {
			if (!this.hero) return null;
			if (this.waypoint && dist2d(this.waypoint.x, this.waypoint.y, x, y) < 1500) {
				this.clearWaypoint();
				return null;
			}
			const spots = this.book.defs.filter((d) => this.book.canStart(d.id)).map((d) => ({ x: d.startX, y: d.startY }));
			spots.push(R.Places.station.player, R.Places.safehouse);
			if (!this.inCar) spots.push(this.car);
			const near = spots.map((s) => ({ s, d: dist2d(s.x, s.y, x, y) })).filter((e) => e.d < 1500).sort((a, b) => a.d - b.d)[0];
			const point = near ? near.s : R.snapToRoad(x, y);
			this.waypoint = { x: Math.round(point.x), y: Math.round(point.y) };
			this.log(`Waypoint x=${this.waypoint.x} y=${this.waypoint.y}`);
			this.updateNavigation(0, true);
			return this.waypoint;
		}

		clearWaypoint() {
			if (!this.waypoint) return false;
			this.waypoint = null;
			this.log('WaypointCleared');
			this.updateNavigation(0, true);
			return true;
		}

		updateCamera(dt) {
			const camera = this.camera;
			const follow = 1 - Math.exp(-12 * dt);
			const here = this.avatar();
			camera.x = lerp(camera.x, here.x, follow);
			camera.y = lerp(camera.y, here.y, follow);
			camera.z = lerp(camera.z, this.inCar ? 0 : this.hero.z, follow);
			if (!this.inCar) return;
			camera.lookIdle += dt;
			if (camera.lookIdle > 2) {
				const back = 1 - Math.exp(-3 * dt);
				camera.lookYaw = lerp(camera.lookYaw, 0, back);
				camera.lookPitch = lerp(camera.lookPitch, 0, back);
			}
			camera.followYaw = L.wrapDeg(camera.followYaw + L.wrapDeg(this.car.yaw - camera.followYaw) * (1 - Math.exp(-7 * dt)));
		}

		viewYaw() {
			if (!this.inCar) return this.camera.yaw;
			return this.camera.mode === 0 ? this.camera.followYaw + this.camera.lookYaw : this.car.yaw + this.camera.lookYaw;
		}

		// Çizim için kamera: { eye, forward, fov (yatay, derece), insideCar }
		view() {
			const camera = this.camera;
			if (this.inCar && camera.mode === 1) {
				const yaw = L.toRad(this.car.yaw);
				const eye = {
					x: this.car.x + Math.cos(yaw) * 20 - Math.sin(yaw) * -35,
					y: this.car.y + Math.sin(yaw) * 20 + Math.cos(yaw) * -35,
					z: 135,
				};
				const look = L.toRad(this.car.yaw + L.clamp(camera.lookYaw, -100, 100));
				const pitch = L.toRad(camera.lookPitch - 4);
				const forward = { x: Math.cos(pitch) * Math.cos(look), y: Math.cos(pitch) * Math.sin(look), z: Math.sin(pitch) };
				return { eye, forward, fov: 88, insideCar: true };
			}
			if (this.inCar) {
				const target = { x: camera.x, y: camera.y, z: 150 };
				const chase = L.followCamera(target, camera.followYaw + camera.lookYaw, -12 + camera.lookPitch, 650, 0, this.world);
				return { ...chase, fov: 88, insideCar: false };
			}
			const target = { x: camera.x, y: camera.y, z: camera.z + 166 };
			const behind = L.followCamera(target, camera.yaw, camera.pitch, 380, 45, this.world);
			return { ...behind, fov: 86, insideCar: false };
		}

		markers() {
			if (!this.hero) return [];
			const out = [];
			if (this.waypoint) out.push({ kind: 'waypoint', x: this.waypoint.x, y: this.waypoint.y, radius: 220 });
			if (this.police.level > 0) out.push({ kind: 'safe', x: R.Places.safehouse.x, y: R.Places.safehouse.y, radius: R.Places.safehouse.radius });
			const goal = this.book.activeObjective();
			if (goal) {
				if (goal.type === 'enter_vehicle') {
					if (!this.inCar) out.push({ kind: 'vehicle', x: this.car.x, y: this.car.y });
				} else out.push({ kind: 'goal', x: goal.x, y: goal.y, radius: goal.radius });
				return out;
			}
			for (const p of this.book.progress) {
				if (p.state !== L.State.available) continue;
				const d = this.book.def(p.id);
				out.push({ kind: 'start', x: d.startX, y: d.startY, radius: 220 });
			}
			return out;
		}

		gpsText() {
			const route = this.route;
			if (!route) return '';
			let text = `${route.target.kind === 'waypoint' ? 'GPS hedefi' : 'Rota'}: ${formatDistance(route.length)}`;
			const turn = route.turn;
			if (turn && turn.distance < 30000) text += ` · ${formatDistance(turn.distance)} sonra ${turn.side === 'right' ? 'sağa ↱' : 'sola ↰'}`;
			return text;
		}

		// Mini harita ve büyük harita için anlık durum.
		mapState() {
			if (!this.hero) return null;
			const here = this.avatar();
			return {
				here: { x: here.x, y: here.y },
				heading: here.yaw,
				viewYaw: this.viewYaw(),
				inCar: this.inCar,
				car: { x: this.car.x, y: this.car.y },
				route: this.route ? [{ x: here.x, y: here.y }, ...this.route.points.slice(this.routeIndex(here))] : null,
				markers: this.markers(),
				police: this.police.cars.map((u) => ({ id: u.id, x: u.car.x, y: u.car.y, mode: u.mode })),
				level: this.police.level,
				waypoint: this.waypoint,
				time: this.time,
			};
		}

		// Rota yeniden hesaplanana kadar geride kalan noktalar çizilmez.
		routeIndex(here) {
			const points = this.route.points;
			let index = 1;
			while (index < points.length - 1) {
				const a = points[index - 1];
				const b = points[index];
				const ux = b.x - a.x;
				const uy = b.y - a.y;
				if ((here.x - b.x) * ux + (here.y - b.y) * uy < 0) break;
				index++;
			}
			return index;
		}

		// Ses karışımı için anlık durum.
		audioState() {
			const state = { flow: this.flow, inCar: false, speed: 0, throttle: 0, skid: 0, wanted: 0, sirens: [] };
			if (!this.hero) return state;
			const here = this.avatar();
			state.wanted = this.police.level;
			if (state.wanted > 0) {
				state.sirens = this.police.cars.filter((u) => u.mode !== 'leave').map((u) => dist2d(here.x, here.y, u.car.x, u.car.y));
			}
			if (this.inCar) {
				const yaw = L.toRad(this.car.yaw);
				state.inCar = true;
				state.speed = L.forwardSpeed(this.car);
				state.throttle = this.router.held('gas') || this.keys.has('KeyW') ? 1 : 0;
				state.skid = Math.abs(-this.car.vx * Math.sin(yaw) + this.car.vy * Math.cos(yaw));
			}
			return state;
		}

		hud() {
			const state = {
				money: formatMoney(this.money),
				inCar: this.inCar,
				speed: this.inCar ? Math.round(L.speedKmh(this.car)) : 0,
				sprint: this.sprint,
				interact: this.interaction ? this.interaction.label : '',
				title: '', objective: '', detail: '',
				toast: this.toast ? this.toast.text : '',
				wanted: this.police.level,
				searching: this.police.searching,
				arrest: L.clamp(this.police.arrest / P.Police.arrestTime, 0, 1),
				safe: L.clamp(this.police.safe / P.Police.safeTime, 0, 1),
				gps: this.gpsText(),
				banner: this.banner,
			};
			if (!this.hero) return state;
			const here = this.avatar();
			const active = this.book.active();
			if (active) {
				const def = this.book.def(active.id);
				const goal = this.book.activeObjective();
				state.title = `${L.typeLabel(def.type)}: ${def.title}`;
				state.objective = goal.text;
				const target = goal.type === 'enter_vehicle' ? this.car : goal;
				state.detail = L.describeTarget(this.viewYaw(), here, target);
				if (goal.timeLimit > 0) state.detail += ` | Süre: ${Math.max(Math.ceil(goal.timeLimit - active.elapsed), 0)} sn`;
				return state;
			}
			let nearest = null;
			let best = Infinity;
			for (const def of this.book.defs) {
				const distance = dist2d(here.x, here.y, def.startX, def.startY);
				if (this.book.canStart(def.id) && distance < best) {
					best = distance;
					nearest = def;
				}
			}
			if (nearest) {
				state.title = `Yeni ${L.typeLabel(nearest.type)}: ${nearest.title}`;
				const atStart = this.interaction && this.interaction.type === 'start' && this.interaction.id === nearest.id;
				state.objective = atStart ? nearest.description : "Sarı işarete git ve BAŞLA'ya dokun.";
				state.detail = L.describeTarget(this.viewYaw(), here, { x: nearest.startX, y: nearest.startY });
			} else {
				state.title = 'Tüm görevler tamamlandı';
				state.objective = 'Şehirde serbestçe dolaşabilirsin.';
			}
			return state;
		}
	}

	const ViceSession = { GameSession, formatMoney, formatDistance, CitySeed, AutosaveSeconds };
	if (isNode) module.exports = ViceSession;
	else root.ViceSession = ViceSession;
})(typeof self !== 'undefined' ? self : this);
