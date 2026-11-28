// Oyun oturumu: menü akışı, etkileşimler, araca binme, görevler, kamera ve kayıt.
// Unreal sürümündeki VicePlayerController davranışının karşılığıdır. Tarayıcıdan bağımsızdır.
(function (root) {
	'use strict';
	const L = typeof module !== 'undefined' && module.exports ? require('./logic.js') : root.ViceLogic;

	const CitySeed = 2026;
	const MissionReach = { foot: 400, car: 600 };
	const AutosaveSeconds = 60;
	const LookDegreesPerRefUnit = 0.16;
	const CameraModes = 2; // 0: takip, 1: sürücü

	const dist2d = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
	const lerp = (a, b, t) => a + (b - a) * t;
	const formatMoney = (value) => '$ ' + String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

	class GameSession {
		// storage: { load(): string|null, save(text): boolean }
		constructor({ missions, storage, log = () => {} }) {
			this.log = log;
			this.storage = storage;
			this.pieces = L.City.generate(CitySeed);
			this.world = L.makeWorld(this.pieces);
			this.limits = L.City.limits();
			const parsed = L.parseMissions(missions);
			this.book = new L.MissionBook();
			this.error = parsed.error || this.book.load(parsed.defs);
			this.router = new L.TouchRouter();
			this.keys = new Set();
			this.tapped = new Set();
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
			this.camera = null;
			this.router.releaseAll();
			this.router.mode = 'foot';
		}

		showToast(text, seconds) {
			this.toast = { text, seconds };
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
			if (ok) this.log(`Saved money=${this.money} inCar=${this.inCar ? 1 : 0} car=${Math.round(this.car.x)},${Math.round(this.car.y)} player=${Math.round(this.hero.x)},${Math.round(this.hero.y)}`);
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
			});
			const note = result.repaired ? 'Kayıttaki hatalı veriler onarıldı.' : 'Kayıt yüklendi.';
			this.showToast(note, 5);
			this.log(`SessionStarted continue=1 money=${this.money} x=${Math.round(data.player.x)} y=${Math.round(data.player.y)}`);
			return { ok: true, note };
		}

		startSession({ money, player, vehicle, inVehicle }) {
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
			if (this.flow === 'playing') return this.pause();
			if (this.flow === 'paused') return this.resume();
			return false;
		}

		// Uygulama arka plana alındığında.
		onBackground() {
			if (this.flow === 'playing') this.pause();
			else if (this.flow === 'paused') this.save();
		}

		// ---- Kare güncellemesi ----
		update(dt) {
			if (this.toast && this.flow === 'playing') {
				this.toast.seconds -= dt;
				if (this.toast.seconds <= 0) this.toast = null;
			}
			if (this.flow !== 'playing') return;
			const router = this.router;
			if (router.consume('pause')) {
				this.pause();
				return;
			}
			router.setMode(this.inCar ? 'car' : 'foot');
			this.updateInteraction();
			router.setInteractAvailable(!!this.interaction);
			if (router.consume('interact') | this.takeKey('KeyE')) this.performInteraction();

			if (this.inCar) this.driveVehicle(dt);
			else this.walk(dt);

			this.updateMissions(dt);
			this.autosave += dt;
			if (this.autosave >= AutosaveSeconds) this.save();
			this.updateCamera(dt);
			this.updateInteraction();
			router.setInteractAvailable(!!this.interaction);
			this.tapped.clear();
		}

		lookDegreesPerPixel() {
			return LookDegreesPerRefUnit / Math.max(this.router.scale, 0.1);
		}

		axis(positive, negative) {
			return (this.keys.has(positive) ? 1 : 0) - (this.keys.has(negative) ? 1 : 0);
		}

		walk(dt) {
			const router = this.router;
			const look = router.consumeLook();
			const degrees = this.lookDegreesPerPixel();
			this.camera.yaw = L.wrapDeg(this.camera.yaw + look.x * degrees);
			this.camera.pitch = L.clamp(this.camera.pitch - look.y * degrees, -65, 40);

			if (router.consume('sprint')) this.sprint = !this.sprint;
			const stick = router.moveAxis();
			const jump = router.consume('jump') | this.takeKey('Space');
			L.stepHero(this.hero, {
				moveX: stick.x + this.axis('KeyD', 'KeyA'),
				moveY: stick.y + this.axis('KeyW', 'KeyS'),
				sprint: this.sprint || this.keys.has('ShiftLeft'),
				jump: !!jump,
			}, this.camera.yaw, dt, this.world, this.limits, L.carObstacles(this.car));
		}

		driveVehicle(dt) {
			const router = this.router;
			L.stepCar(this.car, {
				throttle: router.held('gas') || this.keys.has('KeyW') ? 1 : 0,
				brake: router.held('brake') || this.keys.has('KeyS') ? 1 : 0,
				steer: router.steerAxis() + this.axis('KeyD', 'KeyA'),
				handbrake: router.held('handbrake') || this.keys.has('Space'),
			}, dt, this.world, this.limits);
			this.hero.x = this.car.x;
			this.hero.y = this.car.y;
			this.hero.z = 0;

			const look = router.consumeLook();
			if (look.x !== 0 || look.y !== 0) {
				const degrees = this.lookDegreesPerPixel();
				this.camera.lookIdle = 0;
				this.camera.lookYaw = L.wrapDeg(this.camera.lookYaw + look.x * degrees);
				this.camera.lookPitch = L.clamp(this.camera.lookPitch - look.y * degrees, -30, 22);
			}
			if (router.consume('camera') | this.takeKey('KeyC')) this.camera.mode = (this.camera.mode + 1) % CameraModes;
			if (router.consume('exit') | this.takeKey('KeyF')) this.tryExitVehicle();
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
			this.log('EnteredVehicle');
		}

		tryExitVehicle() {
			if (!this.inCar) return false;
			if (!L.canExit(L.speedKmh(this.car))) {
				this.showToast('Önce yavaşla', 2);
				return false;
			}
			const spot = L.findExitSpot(this.car, this.world, this.limits);
			if (!spot) {
				this.showToast('Burada inecek yer yok', 2);
				return false;
			}
			Object.assign(this.car, { vx: 0, vy: 0, steer: 0 });
			this.hero = L.createHero({ x: spot.x, y: spot.y, z: 0, yaw: this.car.yaw });
			this.inCar = false;
			Object.assign(this.camera, { yaw: this.car.yaw, pitch: -10, x: spot.x, y: spot.y, z: 0 });
			this.router.setMode('foot');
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
			} else if (result.event === 'completed') {
				this.money = L.addMoney(this.money, result.reward);
				this.showToast(`Görev tamamlandı! +$${result.reward}`, 4);
				this.log(`MissionCompleted id=${result.id} reward=${result.reward} money=${this.money}`);
			} else {
				this.showToast('Süre doldu. Görev başarısız.', 4);
				this.log(`MissionFailed id=${result.id}`);
			}
			this.save();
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
			const goal = this.book.activeObjective();
			if (goal) {
				if (goal.type === 'enter_vehicle') return this.inCar ? [] : [{ kind: 'vehicle', x: this.car.x, y: this.car.y }];
				return [{ kind: 'goal', x: goal.x, y: goal.y, radius: goal.radius }];
			}
			return this.book.progress
				.filter((p) => p.state === L.State.available)
				.map((p) => this.book.def(p.id))
				.map((d) => ({ kind: 'start', x: d.startX, y: d.startY, radius: 220 }));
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

	const ViceSession = { GameSession, formatMoney, CitySeed, AutosaveSeconds };
	if (typeof module !== 'undefined' && module.exports) module.exports = ViceSession;
	else root.ViceSession = ViceSession;
})(typeof self !== 'undefined' ? self : this);
