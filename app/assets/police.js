// Polis ve aranma: suç olayları, yıldız düzeyi, takip yapay zekâsı, barikat, yakalama ve kaçış.
// Tarayıcıdan bağımsızdır. Birim cm, açılar derece (saat yönü pozitif).
(function (root) {
	'use strict';
	const isNode = typeof module !== 'undefined' && module.exports;
	const L = isNode ? require('./logic.js') : root.ViceLogic;
	const R = isNode ? require('./roads.js') : root.ViceRoads;

	// Dizilerde sıra aranma düzeyidir (0-5).
	const Police = {
		heat: [0, 1, 4, 8, 13, 19], // düzeye geçiş puanları
		cars: [0, 1, 2, 3, 4, 5], // takip eden araç sayısı
		speed: [0, 2200, 2600, 3000, 3400, 3800],
		escape: [0, 14, 20, 28, 36, 45], // görülmeden geçmesi gereken süre (sn)
		fine: 250, // düzey başına ceza
		sight: 5000, arrestRange: 750, arrestSpeed: 180, arrestTime: 2.5,
		spawnDelay: 2, spawnEvery: 3, spawnMin: 6000, spawnMax: 11500, safeTime: 4,
		roadblockEvery: [0, 0, 0, 24, 18, 14], roadblockMin: 6500, roadblockMax: 14500,
		mass: 1800, blockMass: 2600,
	};

	const Crimes = {
		ram: { heat: 1, level: 1, text: 'Araca çarptın' },
		hardRam: { heat: 2, level: 1, text: 'Sert çarpışma' },
		ped: { heat: 3, level: 1, text: 'Yayaya çarptın' },
		police: { heat: 4, level: 2, text: 'Polis aracına çarptın' },
	};

	const levelFor = (heat) => {
		for (let level = 5; level >= 1; level--) if (heat >= Police.heat[level]) return level;
		return 0;
	};
	const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const degrees = (x, y) => (Math.atan2(y, x) * 180) / Math.PI;

	class PoliceSystem {
		constructor({ world, limits, seed = 1 }) {
			this.world = world;
			this.limits = limits;
			this.enabled = true;
			this.rng = L.makeRandom(seed);
			this.nextId = 1;
			this.reset(0);
		}

		reset(heat, seed) {
			if (seed !== undefined) this.rng = L.makeRandom(seed);
			this.cars = [];
			this.clock = 0;
			this.cooldowns = new Map();
			this.heat = L.clamp(heat || 0, 0, L.Save.maxHeat);
			this.calm();
			if (this.heat > 0) this.unseen = 0;
		}

		calm() {
			this.unseen = 0;
			this.seen = false;
			this.arrest = 0;
			this.safe = 0;
			this.lastSeen = null;
			this.sightTimer = 0;
			this.spawnTimer = Police.spawnDelay;
			this.blockTimer = 6;
		}

		get level() {
			return this.enabled ? levelFor(this.heat) : 0;
		}

		get searching() {
			return this.level > 0 && this.unseen > 3;
		}

		random(low = 0, high = 1) {
			return this.rng.range(low, high);
		}

		pick(count) {
			return this.rng.next() % count;
		}

		// Suç kaydı. key: aynı çarpışmanın art arda sayılmasını önler.
		crime(type, at, key) {
			if (!this.enabled) return null;
			if (key !== undefined) {
				if (this.clock < (this.cooldowns.get(key) || 0)) return null;
				this.cooldowns.set(key, this.clock + 3);
			}
			const crime = Crimes[type];
			const before = this.level;
			this.heat = Math.min(L.Save.maxHeat, Math.max(this.heat + crime.heat, Police.heat[crime.level]));
			this.unseen = 0;
			this.safe = 0;
			this.lastSeen = { x: at.x, y: at.y };
			if (before === 0) {
				this.spawnTimer = Police.spawnDelay;
				this.arrest = 0;
			}
			return { kind: type, text: crime.text, level: this.level, before };
		}

		// Aranma biter; araçlar uzaklaşır.
		clear() {
			this.heat = 0;
			this.cooldowns.clear();
			this.calm();
			for (const unit of this.cars) {
				if (unit.mode === 'leave') continue;
				unit.mode = 'leave';
				unit.age = 0;
				unit.path = null;
				unit.search = this.randomNode();
			}
		}

		// Yakalanınca her şey hemen sıfırlanır.
		arrested() {
			this.clear();
			this.cars = [];
		}

		randomNode(near) {
			let i = this.pick(R.lines.length);
			let j = this.pick(R.lines.length);
			if (near) {
				const closest = (v) => R.lines.reduce((best, c, k) => (Math.abs(c - v) < Math.abs(R.lines[best] - v) ? k : best), 0);
				i = L.clamp(closest(near.x) + this.pick(3) - 1, 0, R.lines.length - 1);
				j = L.clamp(closest(near.y) + this.pick(3) - 1, 0, R.lines.length - 1);
			}
			return R.node(i, j);
		}

		hidden(point, view) {
			const dx = point.x - view.x;
			const dy = point.y - view.y;
			const length = Math.hypot(dx, dy) || 1;
			return (dx * view.fx + dy * view.fy) / length < 0.35;
		}

		addUnit(pose, mode, speed = 0) {
			const car = L.createCar(pose);
			const yaw = L.toRad(pose.yaw);
			car.vx = Math.cos(yaw) * speed;
			car.vy = Math.sin(yaw) * speed;
			const unit = { id: this.nextId++, car, mode, path: null, leg: 1, replan: 0, stuck: 0, reverse: 0, search: null, age: 0 };
			this.cars.push(unit);
			return unit;
		}

		sees(unit, player) {
			if (dist(unit.car, player) > Police.sight) return false;
			return this.world.rayHit({ x: unit.car.x, y: unit.car.y, z: 130 }, { x: player.x, y: player.y, z: 110 }, 150) >= 0.999;
		}

		spawnChaser(ctx) {
			for (let attempt = 0; attempt < 40; attempt++) {
				const segment = R.segments[this.pick(R.segments.length)];
				const s = this.random(300, segment.piece.length - 700);
				const p = R.pointAt(segment.piece, s);
				const d = dist(p, ctx.player);
				if (d < Police.spawnMin || d > Police.spawnMax) continue;
				const f = R.Dirs[segment.d];
				// Önce oyuncuya doğru giden ve kameranın görmediği yerler denenir.
				if (attempt < 28 && (ctx.player.x - p.x) * f.x + (ctx.player.y - p.y) * f.y < 0) continue;
				if (attempt < 28 && d < 9000 && !this.hidden(p, ctx.view)) continue;
				if (ctx.blocked(p.x, p.y, 700)) continue;
				this.addUnit({ x: p.x, y: p.y, yaw: p.yaw }, 'pursue', 1200);
				return true;
			}
			return false;
		}

		// Oyuncunun gittiği yolda, ilerideki kavşağın önüne iki araçlık barikat.
		spawnRoadblock(ctx) {
			if (this.cars.some((u) => u.mode === 'block')) return false;
			const p = ctx.player;
			const d = Math.abs(p.vx) > Math.abs(p.vy) ? (p.vx > 0 ? 0 : 2) : p.vy > 0 ? 1 : 3;
			const across = d % 2 === 0 ? p.y : p.x;
			const line = R.lines.findIndex((c) => Math.abs(across - c) <= R.Half + 200);
			if (line < 0) return false;
			const along = d % 2 === 0 ? p.x : p.y;
			const sign = d < 2 ? 1 : -1;
			const ahead = R.lines
				.map((c) => ({ c, distance: (c - along) * sign - 1300 }))
				.filter((n) => n.distance >= Police.roadblockMin && n.distance <= Police.roadblockMax)
				.sort((a, b) => a.distance - b.distance)[0];
			if (!ahead) return false;
			const at = ahead.c - sign * 1300;
			const center = d % 2 === 0 ? { x: at, y: R.lines[line] } : { x: R.lines[line], y: at };
			if (this.cars.some((u) => dist(u.car, center) < 1200)) return false;
			ctx.clear(center.x, center.y, 1100);
			if (ctx.blocked(center.x, center.y, 800)) return false;
			const right = R.Dirs[R.rightOf(d)];
			for (const offset of [-265, 265]) {
				this.addUnit({ x: center.x + right.x * offset, y: center.y + right.y * offset, yaw: L.wrapDeg(R.Dirs[d].yaw + 90) }, 'block');
			}
			ctx.events.push({ type: 'roadblock', x: center.x, y: center.y });
			return true;
		}

		// ctx: { player: {x,y,vx,vy,speed,inCar}, view, vehicles: [{x,y,vx,vy}], blocked(x,y,r), clear(x,y,r), events }
		step(h, ctx) {
			this.clock += h;
			const level = this.level;
			for (const unit of this.cars.slice()) {
				unit.age += h;
				const far = dist(unit.car, ctx.player);
				const gone = (unit.mode === 'leave' && ((far > 6000 && this.hidden(unit.car, ctx.view)) || unit.age > 25)) ||
					(unit.mode === 'block' && (far > 15000 || unit.age > 45)) || far > 22000;
				if (gone) this.cars.splice(this.cars.indexOf(unit), 1);
			}
			if (level === 0) {
				this.arrest = 0;
				for (const unit of this.cars) this.drive(unit, h, ctx, 0);
				return;
			}
			this.sightTimer -= h;
			if (this.sightTimer <= 0) {
				this.sightTimer = 0.2;
				this.seen = this.cars.some((u) => u.mode !== 'leave' && this.sees(u, ctx.player));
			}
			if (this.seen) {
				this.unseen = 0;
				this.lastSeen = { x: ctx.player.x, y: ctx.player.y };
			} else this.unseen += h;
			if (!this.lastSeen) this.lastSeen = { x: ctx.player.x, y: ctx.player.y };

			const home = R.Places.safehouse;
			this.safe = !this.seen && dist(ctx.player, home) <= home.radius ? this.safe + h : 0;
			if (this.safe >= Police.safeTime || this.unseen >= Police.escape[level]) {
				ctx.events.push({ type: 'escaped', safe: this.safe >= Police.safeTime, level });
				this.clear();
				return;
			}

			this.spawnTimer -= h;
			// Çok geride kalan takip aracı yenisiyle değiştirilir.
			const lost = this.cars.find((u) => u.mode === 'pursue' && dist(u.car, ctx.player) > 14000 && this.hidden(u.car, ctx.view));
			if (lost) this.cars.splice(this.cars.indexOf(lost), 1);
			if (this.spawnTimer <= 0 && this.cars.filter((u) => u.mode === 'pursue').length < Police.cars[level]) {
				this.spawnTimer = this.spawnChaser(ctx) ? Police.spawnEvery : 0.5;
			}
			this.blockTimer -= h;
			if (level >= 3 && this.blockTimer <= 0 && ctx.player.inCar && ctx.player.speed > 700) {
				this.blockTimer = this.spawnRoadblock(ctx) ? Police.roadblockEvery[level] : 1.5;
			}
			for (const unit of this.cars) this.drive(unit, h, ctx, level);

			const close = this.cars.some((u) => u.mode !== 'leave' && dist(u.car, ctx.player) < Police.arrestRange && this.sees(u, ctx.player));
			if (close && ctx.player.speed < Police.arrestSpeed) this.arrest += h;
			else this.arrest = Math.max(this.arrest - 2 * h, 0);
			if (this.arrest >= Police.arrestTime) {
				this.arrest = 0;
				ctx.events.push({ type: 'arrest', level });
			}
		}

		// Aracın genişliği boyunca hedefe kadar önü açık mı? (Direkler ve ağaçlar da sayılır.)
		open(car, target) {
			const length = dist(car, target) || 1;
			const nx = (-(target.y - car.y) / length) * 120;
			const ny = ((target.x - car.x) / length) * 120;
			return [-1, 0, 1].every((k) => this.world.rayHit({ x: car.x + nx * k, y: car.y + ny * k, z: 80 }, { x: target.x + nx * k, y: target.y + ny * k, z: 80 }, 0) >= 0.999);
		}

		// Yol üzerinde bir sonraki hedef noktayı bulur.
		follow(unit) {
			const car = unit.car;
			const path = unit.path;
			while (unit.leg < path.length - 1 && dist(path[unit.leg], car) < 900) unit.leg++;
			const a = path[unit.leg - 1];
			const b = path[unit.leg];
			const length = dist(a, b) || 1;
			const ux = (b.x - a.x) / length;
			const uy = (b.y - a.y) / length;
			const speed = Math.abs(L.forwardSpeed(car));
			const along = L.clamp((car.x - a.x) * ux + (car.y - a.y) * uy + 650 + speed * 0.35, 0, length);
			let corner = Infinity;
			if (unit.leg < path.length - 1) {
				const c = path[unit.leg + 1];
				const turn = Math.abs(L.wrapDeg(degrees(c.x - b.x, c.y - b.y) - degrees(b.x - a.x, b.y - a.y)));
				if (turn > 30) corner = dist(car, b);
			}
			return { x: a.x + ux * along, y: a.y + uy * along, corner };
		}

		drive(unit, h, ctx, level) {
			const car = unit.car;
			if (unit.mode === 'block') {
				const speed = Math.hypot(car.vx, car.vy);
				if (speed > 0) {
					const keep = Math.max(speed - 1500 * h, 0) / speed;
					car.vx *= keep;
					car.vy *= keep;
					car.x += car.vx * h;
					car.y += car.vy * h;
				}
				return;
			}
			const player = ctx.player;
			let target;
			let direct = false;
			let max = Police.speed[level] || 1400;
			if (unit.mode === 'leave') target = unit.search;
			else if (this.seen || this.unseen < 2) {
				const lead = L.clamp(dist(car, player) / 5000, 0, 0.5);
				target = { x: player.x + player.vx * lead, y: player.y + player.vy * lead };
				direct = true;
			} else {
				// Son görüldüğü yere gidip çevreyi arar.
				if (!unit.search || dist(car, unit.search) < 900) unit.search = unit.search ? this.randomNode(this.lastSeen) : this.lastSeen;
				target = unit.search;
				max = Math.min(max, 1700);
			}
			if (direct) unit.search = null;
			const distance = dist(car, target);
			let aim;
			let wanted = max;
			// Sıkıştıktan sonra bir süre düz gitmek yerine yol izlenir.
			unit.detour = Math.max((unit.detour || 0) - h, 0);
			if (direct && distance < 4500 && unit.detour === 0 && this.open(car, target)) {
				aim = target;
				unit.path = null;
				const away = ((player.x - car.x) * player.vx + (player.y - car.y) * player.vy) / (dist(car, player) || 1);
				wanted = Math.min(max, Math.max(away, 0) + Math.sqrt(1700 * Math.max(dist(car, player) - 640, 0)));
			} else {
				unit.replan -= h;
				if (!unit.path || unit.replan <= 0) {
					unit.path = R.route(car, target).points;
					unit.leg = 1;
					unit.replan = 1;
				}
				if (unit.path.length < 2) unit.path = [{ x: car.x, y: car.y }, target];
				const next = this.follow(unit);
				aim = next;
				if (next.corner < Infinity) wanted = Math.min(wanted, Math.sqrt(750 ** 2 + 1700 * Math.max(next.corner - 700, 0)));
				if (direct && dist(car, player) < 1500) wanted = Math.min(wanted, 600 + Math.sqrt(1700 * Math.max(dist(car, player) - 640, 0)));
			}
			const speed = L.forwardSpeed(car);
			const error = L.wrapDeg(degrees(aim.x - car.x, aim.y - car.y) - car.yaw);
			if (Math.abs(error) > 45) wanted = Math.min(wanted, 600);
			let steer = L.clamp(error / 28, -1, 1);

			// Önündeki araçların etrafından dolaşır.
			const yaw = L.toRad(car.yaw);
			const reach = 500 + Math.abs(speed) * 0.7;
			for (const other of ctx.vehicles) {
				if (other === car) continue;
				const rx = other.x - car.x;
				const ry = other.y - car.y;
				const front = rx * Math.cos(yaw) + ry * Math.sin(yaw);
				const side = -rx * Math.sin(yaw) + ry * Math.cos(yaw);
				if (front <= 0 || front > reach || Math.abs(side) > 260) continue;
				if (direct && dist(other, player) < 60) continue; // hedefteki oyuncu aracı
				steer = L.clamp(steer - Math.sign(side || 1) * 0.55 * (1 - front / reach), -1, 1);
				wanted = Math.min(wanted, Math.hypot(other.vx, other.vy) + 300 + Math.sqrt(1700 * Math.max(front - 560, 0)));
			}

			const input = { throttle: speed < wanted - 60 ? 1 : 0, brake: speed > wanted + 160 && speed > 60 ? 1 : 0, steer, handbrake: false };
			if (wanted < 60) {
				input.throttle = 0;
				input.brake = speed > 80 ? 1 : 0;
				input.handbrake = speed <= 80;
				unit.stuck = 0;
			} else unit.stuck = Math.abs(speed) < 80 ? unit.stuck + h : 0;
			if (unit.stuck > 1.2) {
				unit.reverse = 1.1;
				unit.stuck = 0;
				unit.path = null;
				unit.detour = 3;
			}
			if (unit.reverse > 0) {
				unit.reverse -= h;
				input.throttle = 0;
				input.brake = 1;
				input.handbrake = false;
				input.steer = error > 0 ? -1 : 1;
			}
			L.stepCar(car, input, h, this.world, this.limits);
		}
	}

	const VicePolice = { Police, Crimes, levelFor, PoliceSystem };
	if (isNode) module.exports = VicePolice;
	else root.VicePolice = VicePolice;
})(typeof self !== 'undefined' ? self : this);
