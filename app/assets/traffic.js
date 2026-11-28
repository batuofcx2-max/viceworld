// Trafik ve yayalar: yapay zekâ sürüşü, yaya davranışı, araç çarpışmaları ve yoğunluk.
// Tarayıcıdan bağımsızdır. Birim cm, açılar derece (saat yönü pozitif).
(function (root) {
	'use strict';
	const isNode = typeof module !== 'undefined' && module.exports;
	const L = isNode ? require('./logic.js') : root.ViceLogic;
	const R = isNode ? require('./roads.js') : root.ViceRoads;

	const Body = { halfLength: L.Car.length / 2, halfWidth: L.Car.width / 2, radius: L.Car.radius };
	const PedRadius = 32;

	const Traffic = {
		// Cihaz hızına göre seçilen yoğunluk düzeyleri (en düşükten en yükseğe).
		density: [{ cars: 6, peds: 10 }, { cars: 10, peds: 18 }, { cars: 14, peds: 26 }, { cars: 18, peds: 34 }],
		cruise: [850, 1200], turn: { straight: 1200, right: 420, left: 620 }, accel: 450, brake: 1100, hardBrake: 2600,
		stopLine: 1100, // ışıkta ön tamponun kavşak merkezine uzaklığı
		passShift: 250, passSpeed: 380, laneMin: 100, laneMax: 600,
		spawnMin: 5500, spawnClear: 9500, spawnMax: 13000, despawn: 16000, startMin: 4500,
		pedMin: 3000, pedClear: 7000, pedMax: 11000, pedDespawn: 13500,
		mass: 1400, colors: 8, models: 3,
	};

	const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const degrees = (x, y) => (Math.atan2(y, x) * 180) / Math.PI;

	// Aracın çarpışma daireleri.
	function circlesOf(body) {
		const yaw = L.toRad(body.yaw);
		const c = Math.cos(yaw);
		const s = Math.sin(yaw);
		return L.Car.circles.map((o) => ({ x: body.x + c * o, y: body.y + s * o, r: Body.radius }));
	}

	// Aracı duvarlardan dışarı iter; duvara doğru olan hızı söndürür.
	function pushFromWalls(body, world, limits, bounce = 1.2) {
		const yaw = L.toRad(body.yaw);
		let hit = false;
		for (const offset of L.Car.circles) {
			const circle = { x: body.x + Math.cos(yaw) * offset, y: body.y + Math.sin(yaw) * offset };
			const before = { x: circle.x, y: circle.y };
			const normals = world.pushOut(circle, Body.radius, 0, 150);
			if (!normals.length) continue;
			hit = true;
			body.x += circle.x - before.x;
			body.y += circle.y - before.y;
			for (const n of normals) {
				const into = body.vx * n.x + body.vy * n.y;
				if (into < 0) {
					body.vx -= bounce * into * n.x;
					body.vy -= bounce * into * n.y;
				}
			}
		}
		body.x = L.clamp(body.x, -limits.halfExtent, limits.halfExtent);
		body.y = L.clamp(body.y, -limits.halfExtent, limits.halfExtent);
		return hit;
	}

	// Araç-araç çarpışmaları. items: [{ body: {x,y,yaw,vx,vy}, mass, tag, spin(derece/sn) }]
	// Dönen olaylar: { a, b, impact (yaklaşma hızı), approachA, approachB, x, y }
	function collide(items) {
		const events = [];
		for (let p = 0; p < items.length; p++) {
			for (let q = p + 1; q < items.length; q++) {
				const A = items[p];
				const B = items[q];
				const a = A.body;
				const b = B.body;
				if (Math.abs(a.x - b.x) > 700 || Math.abs(a.y - b.y) > 700) continue;
				let best = null;
				for (const ca of circlesOf(a)) {
					for (const cb of circlesOf(b)) {
						const dx = cb.x - ca.x;
						const dy = cb.y - ca.y;
						const d = Math.hypot(dx, dy);
						const depth = ca.r + cb.r - d;
						if (depth > 0 && (!best || depth > best.depth)) {
							best = { depth, nx: d > 1e-6 ? dx / d : 1, ny: d > 1e-6 ? dy / d : 0, x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 };
						}
					}
				}
				if (!best) continue;
				const { nx, ny, depth } = best;
				const share = B.mass / (A.mass + B.mass);
				a.x -= nx * depth * share;
				a.y -= ny * depth * share;
				b.x += nx * depth * (1 - share);
				b.y += ny * depth * (1 - share);
				const approachA = a.vx * nx + a.vy * ny;
				const approachB = -(b.vx * nx + b.vy * ny);
				const closing = approachA + approachB;
				if (closing > 0) {
					const impulse = (1.25 * closing) / (1 / A.mass + 1 / B.mass);
					a.vx -= (nx * impulse) / A.mass;
					a.vy -= (ny * impulse) / A.mass;
					b.vx += (nx * impulse) / B.mass;
					b.vy += (ny * impulse) / B.mass;
					// Temas noktası merkezden uzaktaysa araç döner.
					for (const [item, fx, fy] of [[A, -nx * impulse, -ny * impulse], [B, nx * impulse, ny * impulse]]) {
						const torque = (best.x - item.body.x) * fy - (best.y - item.body.y) * fx;
						const rate = L.clamp(torque / (item.mass * 30000), -2.5, 2.5);
						if (item.spin) item.spin((rate * 180) / Math.PI);
					}
				}
				events.push({ a: A, b: B, impact: Math.max(closing, 0), approachA, approachB, x: best.x, y: best.y });
			}
		}
		return events;
	}

	// ---- Yaya yürüyüş halkaları ----
	const corner = (ix, iy, inset, k) => {
		const b = L.City.blockBounds(ix, iy);
		return { x: k === 0 || k === 3 ? b.minX + inset : b.maxX - inset, y: k < 2 ? b.minY + inset : b.maxY - inset };
	};
	// Köşeden karşıya geçilebilen komşular: [dx, dy, komşudaki köşe]
	const Crossings = [
		[[-1, 0, 1], [0, -1, 3]],
		[[1, 0, 0], [0, -1, 2]],
		[[1, 0, 3], [0, 1, 1]],
		[[-1, 0, 2], [0, 1, 0]],
	];
	const cornerNode = (ix, iy, k) => ({ i: ix + (k === 1 || k === 2 ? 1 : 0), j: iy + (k >= 2 ? 1 : 0) });
	const Blocks = L.City.blocks;

	class TrafficSystem {
		constructor({ world, limits, seed = 1 }) {
			this.world = world;
			this.limits = limits;
			this.level = 2;
			this.enabled = true;
			this.reset(seed);
		}

		reset(seed) {
			if (seed !== undefined) this.rng = L.makeRandom(seed);
			this.cars = [];
			this.peds = [];
			this.claims = new Map();
			this.nextId = 1;
			this.manage = 0;
		}

		random(low = 0, high = 1) {
			return this.rng.range(low, high);
		}

		pick(count) {
			return this.rng.next() % count;
		}

		get target() {
			return this.enabled ? Traffic.density[this.level] : { cars: 0, peds: 0 };
		}

		setDensity(level) {
			this.level = L.clamp(Math.round(level), 0, Traffic.density.length - 1);
		}

		// Kameranın önünde ve yakınındaki noktalar "görünür" sayılır.
		hidden(point, view) {
			const dx = point.x - view.x;
			const dy = point.y - view.y;
			const length = Math.hypot(dx, dy) || 1;
			return (dx * view.fx + dy * view.fy) / length < 0.35;
		}

		// ---- Araç ekleme / çıkarma ----
		chooseTurn(i, j, dir) {
			const node = R.step(i, j, dir);
			const options = [[dir, 50], [R.rightOf(dir), 25], [R.leftOf(dir), 25]].filter(([d]) => {
				const next = R.step(node.i, node.j, d);
				return R.inGrid(next.i, next.j);
			});
			let roll = this.pick(options.reduce((sum, [, w]) => sum + w, 0));
			for (const [d, w] of options) {
				if (roll < w) return d;
				roll -= w;
			}
			return options[0][0];
		}

		addCar(segment, s) {
			const p = R.pointAt(segment.piece, s);
			const cruise = this.random(Traffic.cruise[0], Traffic.cruise[1]);
			const car = {
				id: this.nextId++, model: this.pick(Traffic.models), color: this.pick(Traffic.colors),
				x: p.x, y: p.y, yaw: p.yaw, vx: 0, vy: 0, speed: cruise * 0.7, cruise, mode: 'drive',
				i: segment.i, j: segment.j, dir: segment.d, nextDir: 0, phase: 'segment', piece: segment.piece, s,
				shift: 0, shiftTarget: 0, blocked: 0, horn: 0, claim: null, leaving: null,
				knock: 0, spinRate: 0, offX: 0, offY: 0, offYaw: 0, braking: false,
			};
			car.nextDir = this.chooseTurn(car.i, car.j, car.dir);
			const yaw = L.toRad(p.yaw);
			car.vx = Math.cos(yaw) * car.speed;
			car.vy = Math.sin(yaw) * car.speed;
			this.cars.push(car);
			return car;
		}

		release(car) {
			for (const slot of ['claim', 'leaving']) {
				const key = car[slot];
				if (key === null) continue;
				const list = (this.claims.get(key) || []).filter((c) => c.car !== car);
				if (list.length) this.claims.set(key, list);
				else this.claims.delete(key);
				car[slot] = null;
			}
		}

		removeCar(car) {
			this.release(car);
			this.cars.splice(this.cars.indexOf(car), 1);
		}

		vehicleNear(x, y, radius, others = []) {
			return this.cars.some((c) => Math.hypot(c.x - x, c.y - y) < radius) || others.some((c) => Math.hypot(c.x - x, c.y - y) < radius);
		}

		trySpawnCar(ctx, minimum, requireHidden) {
			const segment = R.segments[this.pick(R.segments.length)];
			const s = this.random(200, segment.piece.length - 900);
			const p = R.pointAt(segment.piece, s);
			const d = dist(p, ctx.player);
			if (d < minimum || d > Traffic.spawnMax) return null;
			if (requireHidden && d < Traffic.spawnClear && !this.hidden(p, ctx.view)) return null;
			if (this.vehicleNear(p.x, p.y, 1100, ctx.others)) return null;
			return this.addCar(segment, s);
		}

		// ---- Yaya ekleme ----
		addPed(ix, iy, inset, edge, t) {
			const cw = inset < 200 ? 1 : -1;
			const a = corner(ix, iy, inset, edge);
			const b = corner(ix, iy, inset, (edge + 1) % 4);
			const x = a.x + (b.x - a.x) * t;
			const y = a.y + (b.y - a.y) * t;
			const target = cw > 0 ? (edge + 1) % 4 : edge;
			const goal = corner(ix, iy, inset, target);
			const ped = {
				id: this.nextId++, variant: this.pick(6), x, y, yaw: degrees(goal.x - x, goal.y - y), vx: 0, vy: 0, speed: 0,
				pace: this.random(105, 175), state: 'walk', timer: 0, ix, iy, inset, corner: target, cw, goal, cross: null, stride: 0, stuck: 0,
			};
			this.peds.push(ped);
			return ped;
		}

		trySpawnPed(ctx, minimum, requireHidden) {
			const ix = this.pick(Blocks);
			const iy = this.pick(Blocks);
			const inset = this.pick(2) ? 100 : 300;
			const edge = this.pick(4);
			const t = this.random(0.05, 0.95);
			const a = corner(ix, iy, inset, edge);
			const b = corner(ix, iy, inset, (edge + 1) % 4);
			const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
			const d = dist(p, ctx.player);
			if (d < minimum || d > Traffic.pedMax) return null;
			if (requireHidden && d < Traffic.pedClear && !this.hidden(p, ctx.view)) return null;
			return this.addPed(ix, iy, inset, edge, t);
		}

		// Oturum başında şehri doldurur.
		populate(ctx) {
			for (let attempt = 0; attempt < 600 && this.cars.length < this.target.cars; attempt++) this.trySpawnCar(ctx, Traffic.startMin, false);
			for (let attempt = 0; attempt < 900 && this.peds.length < this.target.peds; attempt++) this.trySpawnPed(ctx, 1500, false);
		}

		// Uzaktakileri kaldırır, eksikleri görünmeyen yerlerde doğurur.
		balance(ctx) {
			const far = (entity) => dist(entity, ctx.player);
			for (const car of this.cars.slice()) {
				const d = far(car);
				const lost = car.mode === 'wreck' || car.blocked > 20;
				if (d > Traffic.despawn || (lost && d > 4000 && this.hidden(car, ctx.view))) this.removeCar(car);
			}
			this.peds = this.peds.filter((ped) => far(ped) <= Traffic.pedDespawn && !(ped.stuck > 6 && this.hidden(ped, ctx.view)));
			const surplus = (list, count, minimum) =>
				list.slice().sort((a, b) => far(b) - far(a)).slice(0, Math.max(list.length - count, 0)).filter((e) => far(e) > minimum && (far(e) > 9000 || this.hidden(e, ctx.view)));
			for (const car of surplus(this.cars, this.target.cars, 4000)) this.removeCar(car);
			for (const ped of surplus(this.peds, this.target.peds, 3000)) this.peds.splice(this.peds.indexOf(ped), 1);
			for (let attempt = 0; attempt < 12 && this.cars.length < this.target.cars; attempt++) this.trySpawnCar(ctx, Traffic.spawnMin, true);
			for (let attempt = 0; attempt < 20 && this.peds.length < this.target.peds; attempt++) this.trySpawnPed(ctx, Traffic.pedMin, true);
		}

		// Belirtilen çemberdeki sivil araç ve yayaları kaldırır (barikat, karakol).
		clearAround(x, y, radius) {
			for (const car of this.cars.slice()) if (Math.hypot(car.x - x, car.y - y) < radius) this.removeCar(car);
			this.peds = this.peds.filter((p) => Math.hypot(p.x - x, p.y - y) >= radius);
		}

		// (x,y) noktasında "radius" yarıçaplı bir şey sivil araçla çakışır mı?
		vehicleAt(x, y, radius) {
			return this.cars.some((car) => circlesOf(car).some((c) => Math.hypot(c.x - x, c.y - y) < c.r + radius));
		}

		// ---- Kare güncellemesi ----
		// ctx: { time, player: {x,y}, view: {x,y,fx,fy}, hero: {x,y,vx,vy}|null,
		//        others: [{x,y,yaw,vx,vy,tag}], events: [] }
		step(h, ctx) {
			this.manage -= h;
			if (this.manage <= 0) {
				this.manage = 0.4;
				this.balance(ctx);
			}
			const obstacles = this.obstacles(ctx);
			for (const car of this.cars) {
				car.horn = Math.max(car.horn - h, 0);
				if (car.mode === 'drive') this.drive(car, h, ctx, obstacles);
				else this.slide(car, h);
			}
			const vehicles = this.cars.map((c) => ({ body: c, tag: c.mode === 'drive' ? 'civil' : 'knocked' }))
				.concat(ctx.others.map((o) => ({ body: o, tag: o.tag })))
				.map((v) => ({ ...v, circles: circlesOf(v.body), speed: Math.hypot(v.body.vx, v.body.vy) }));
			for (const ped of this.peds) this.stepPed(ped, h, ctx, vehicles);
			this.separatePeds();
		}

		obstacles(ctx) {
			const list = [];
			const addVehicle = (body, id, tag) => {
				const speed = Math.hypot(body.vx, body.vy);
				for (const c of circlesOf(body)) list.push({ x: c.x, y: c.y, r: c.r, vx: body.vx, vy: body.vy, speed, id, tag });
			};
			// "civil": kurallara uyan trafik (sırada beklenir); "wreck": savrulmuş veya enkaz (yanından geçilir).
			for (const car of this.cars) addVehicle(car, car.id, car.mode === 'drive' ? 'civil' : 'wreck');
			for (const other of ctx.others) addVehicle(other, -1, other.tag);
			if (ctx.hero) list.push({ x: ctx.hero.x, y: ctx.hero.y, r: 40, vx: ctx.hero.vx, vy: ctx.hero.vy, speed: Math.hypot(ctx.hero.vx, ctx.hero.vy), id: -2, tag: 'player' });
			for (const ped of this.peds) {
				if (ped.state === 'down' || !this.onRoadArea(ped)) continue;
				list.push({ x: ped.x, y: ped.y, r: PedRadius, vx: ped.vx, vy: ped.vy, speed: Math.hypot(ped.vx, ped.vy), id: -3, tag: 'ped' });
			}
			return list;
		}

		onRoadArea(p) {
			return L.City.isOnRoad(p.x, p.y);
		}

		// Aracın izleyeceği yolda s+a uzaklığındaki nokta (bir sonraki parçalara taşar).
		pathPoint(car, a, shift) {
			let piece = car.piece;
			let s = car.s + a;
			if (s > piece.length) {
				s -= piece.length;
				const node = R.step(car.i, car.j, car.dir);
				if (car.phase === 'segment') {
					piece = R.junctionPiece(node.i, node.j, car.dir, car.nextDir);
					if (s > piece.length) {
						s -= piece.length;
						piece = R.segmentPiece(node.i, node.j, car.nextDir);
					}
				} else piece = R.segmentPiece(node.i, node.j, car.nextDir);
			}
			const p = R.pointAt(piece, s);
			const yaw = L.toRad(p.yaw);
			return { x: p.x - Math.sin(yaw) * shift, y: p.y + Math.cos(yaw) * shift, yaw: p.yaw };
		}

		// Yol boyunca ilk engel: { gap, speedAlong, stationary, tag } veya null.
		scan(car, reach, obstacles, from = 0, shiftGoal = car.shiftTarget) {
			const yaw = L.toRad(car.yaw);
			const fx = Math.cos(yaw);
			const fy = Math.sin(yaw);
			const nearby = obstacles.filter((o) => o.id !== car.id && Math.abs(o.x - car.x) < reach + 800 && Math.abs(o.y - car.y) < reach + 800);
			if (!nearby.length) return null;
			for (let a = from; a <= reach + Body.halfLength; a += 100) {
				const shift = car.shift + (shiftGoal - car.shift) * L.clamp(a / 350, 0, 1);
				const p = this.pathPoint(car, a, shift);
				for (const o of nearby) {
					const limit = Body.halfWidth + o.r + 15;
					if (Math.abs(o.x - p.x) >= limit || Math.abs(o.y - p.y) >= limit || Math.hypot(o.x - p.x, o.y - p.y) >= limit) continue;
					// Aracın yanındaki yayalar yolu kapatmaz (aksi halde ikisi de birbirini bekler).
					const ahead = (o.x - car.x) * fx + (o.y - car.y) * fy;
					if (ahead <= (o.r < Body.radius ? Body.halfLength - 40 : 60)) continue;
					const heading = L.toRad(p.yaw);
					return {
						gap: Math.max(a - 120, 0), tag: o.tag, stationary: o.speed < 60,
						speedAlong: Math.max(o.vx * Math.cos(heading) + o.vy * Math.sin(heading), 0),
					};
				}
			}
			return null;
		}

		// Duran bir engelin yanından geçmek için şerit içinde kayma seçer.
		choosePass(car, obstacles) {
			for (const shift of [-Traffic.passShift, Traffic.passShift]) {
				const lane = R.LaneOffset + shift;
				if (lane < Traffic.laneMin || lane > Traffic.laneMax) continue;
				if (!this.scan(car, 1500, obstacles.filter((o) => o.speed < 60 || o.tag === 'civil'), 0, shift)) {
					car.shiftTarget = shift;
					return true;
				}
			}
			return false;
		}

		// Engel geride kaldıysa şerit ortasına dönülebilir.
		laneClear(car, obstacles) {
			const stationary = obstacles.filter((o) => o.id !== car.id && o.speed < 60 && Math.abs(o.x - car.x) < 2000 && Math.abs(o.y - car.y) < 2000);
			for (let a = -450; a <= 900; a += 120) {
				const s = car.s + a;
				if (s < 0) continue;
				const p = this.pathPoint(car, a, 0);
				if (stationary.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < Body.halfWidth + o.r + 15)) return false;
			}
			return true;
		}

		conflicts(key, car, turn) {
			return (this.claims.get(key) || []).some((c) => {
				if (c.car === car || c.dir === car.dir) return false;
				if (R.axisOf(c.dir) === R.axisOf(car.dir)) return c.turn === 'left' || turn === 'left';
				return true;
			});
		}

		// Çıkış şeridinin başı doluysa kavşağa girilmez.
		exitBlocked(car, node, obstacles) {
			const exit = R.segmentPiece(node.i, node.j, car.nextDir);
			for (let s = 0; s <= 500; s += 250) {
				const p = R.pointAt(exit, s);
				if (obstacles.some((o) => o.id !== car.id && (o.speed < 120 || o.tag === 'ped') && Math.hypot(o.x - p.x, o.y - p.y) < Body.halfWidth + o.r)) return true;
			}
			return false;
		}

		// Kavşağa hızla yaklaşan oyuncu aracına yol verilir (kuralı o çiğnese bile).
		playerComing(node, car, turn, ctx) {
			const player = (ctx.others || []).find((o) => o.tag === 'player');
			if (!player) return false;
			const speed = Math.hypot(player.vx, player.vy);
			if (speed < 400) return false;
			const center = R.node(node.i, node.j);
			const dx = center.x - player.x;
			const dy = center.y - player.y;
			const ahead = (dx * player.vx + dy * player.vy) / speed;
			const miss = Math.abs(dx * player.vy - dy * player.vx) / speed;
			if (miss > R.Half || ahead < 0 || ahead > speed * 3.5 + R.Half) return false;
			const heading = Math.abs(player.vx) > Math.abs(player.vy) ? (player.vx > 0 ? 0 : 2) : player.vy > 0 ? 1 : 3;
			if (heading === car.dir) return false;
			return heading === (car.dir + 2) % 4 ? turn === 'left' : true;
		}

		claim(car, node, turn) {
			const key = node.i * 16 + node.j;
			const list = this.claims.get(key) || [];
			list.push({ car, dir: car.dir, turn });
			this.claims.set(key, list);
			car.claim = key;
		}

		drive(car, h, ctx, obstacles) {
			const turn = R.turnOf(car.dir, car.nextDir);
			const node = R.step(car.i, car.j, car.dir);
			let limit = car.cruise;
			let waitingAtLight = false;
			const stopAt = car.piece.length - (Traffic.stopLine - R.Half) - Body.halfLength;
			if (car.phase === 'segment') {
				if (turn !== 'straight') limit = Math.min(limit, Math.sqrt(Traffic.turn[turn] ** 2 + Traffic.brake * Math.max(car.piece.length - car.s, 0)));
				if (car.claim === null && car.s <= stopAt + 40) {
					const toStop = stopAt - car.s;
					const braking = (car.speed * car.speed) / (2 * Traffic.brake);
					const state = R.lightState(node.i, node.j, R.axisOf(car.dir), ctx.time);
					const mayGo = state === 'green' || (state === 'yellow' && toStop < braking);
					const near = toStop < Math.max(braking + 150, 500);
					const key = node.i * 16 + node.j;
					if (mayGo && near && !this.conflicts(key, car, turn) && !this.exitBlocked(car, node, obstacles) && !this.playerComing(node, car, turn, ctx)) this.claim(car, node, turn);
					if (car.claim === null && (!mayGo || near)) {
						waitingAtLight = true;
						limit = Math.min(limit, Math.sqrt(1.2 * Traffic.brake * Math.max(toStop - 5, 0)));
					}
				}
			} else {
				limit = Math.min(limit, Traffic.turn[turn]);
			}
			const reach = 600 + car.speed * 1.1;
			const hit = this.scan(car, reach, obstacles);
			if (hit) {
				// Duran yabancı engellerin gerisinde, yanından geçecek kadar yer bırakılır.
				const buffer = hit.tag === 'civil' ? 150 : hit.tag === 'ped' ? 180 : 320;
				limit = Math.min(limit, Math.max(hit.speedAlong - 50, 0) + Math.sqrt(1.2 * Traffic.brake * Math.max(hit.gap - buffer, 0)));
			}
			if (car.shiftTarget !== 0 || Math.abs(car.shift) > 20) limit = Math.min(limit, Traffic.passSpeed);
			if (car.speed < limit) car.speed = Math.min(limit, car.speed + Traffic.accel * h);
			else {
				const rate = (hit && hit.gap < 250) || car.speed - limit > 400 ? Traffic.hardBrake : Traffic.brake;
				car.speed = Math.max(limit, car.speed - rate * h);
			}
			car.braking = limit < car.speed - 20 || car.speed < 5;

			// Engel yüzünden bekleme, korna ve yanından geçme.
			const stuck = car.speed < 40 && !!hit && (!waitingAtLight || hit.stationary);
			car.blocked = stuck ? car.blocked + h : 0;
			if (stuck && hit.tag === 'player' && car.blocked > 0.8 && car.horn <= 0) {
				car.horn = 6;
				ctx.events.push({ type: 'horn', x: car.x, y: car.y });
			}
			if (car.phase === 'segment') {
				// Oyuncuya önce korna çalınır, yol açılmazsa yanından geçilir.
				// Sırada bekleyen trafik ve yayalar sollanmaz.
				const passable = stuck && hit.stationary && hit.tag !== 'ped' && hit.tag !== 'civil';
				if (car.shiftTarget === 0 && passable && car.blocked > (hit.tag === 'player' ? 2.5 : 1.2) && car.s < stopAt - 300) this.choosePass(car, obstacles);
				else if (car.shiftTarget !== 0 && this.laneClear(car, obstacles)) car.shiftTarget = 0;
			} else car.shiftTarget = 0;

			// İlerleme
			car.s += car.speed * h;
			while (car.s > car.piece.length) {
				car.s -= car.piece.length;
				const at = R.step(car.i, car.j, car.dir);
				if (car.phase === 'segment') {
					if (car.claim === null) this.claim(car, at, R.turnOf(car.dir, car.nextDir));
					car.piece = R.junctionPiece(at.i, at.j, car.dir, car.nextDir);
					car.phase = 'junction';
				} else {
					car.i = at.i;
					car.j = at.j;
					car.dir = car.nextDir;
					car.piece = R.segmentPiece(car.i, car.j, car.dir);
					car.phase = 'segment';
					car.nextDir = this.chooseTurn(car.i, car.j, car.dir);
					car.leaving = car.claim;
					car.claim = null;
				}
			}
			if (car.leaving !== null && car.phase === 'segment' && car.s > 400) {
				const key = car.leaving;
				const list = (this.claims.get(key) || []).filter((c) => c.car !== car);
				if (list.length) this.claims.set(key, list);
				else this.claims.delete(key);
				car.leaving = null;
			}

			const before = car.shift;
			car.shift = L.approach(car.shift, car.shiftTarget, Math.min(220, car.speed * 0.7) * h);
			const settle = Math.exp((-car.speed * h) / 250);
			car.offX *= settle;
			car.offY *= settle;
			car.offYaw *= settle;
			const p = this.pathPoint(car, 0, car.shift);
			const x = p.x + car.offX;
			const y = p.y + car.offY;
			car.vx = (x - car.x) / h;
			car.vy = (y - car.y) / h;
			car.x = x;
			car.y = y;
			const slant = car.speed > 50 ? degrees(car.speed, (car.shift - before) / h) : 0;
			car.yaw = L.wrapDeg(p.yaw + slant + car.offYaw);
		}

		// Çarpışmadan sonra yapay zekâ devre dışı kalır; araç savrulup durur.
		knock(car, spinRate = 0) {
			if (car.mode === 'drive') {
				this.release(car);
				car.mode = 'knocked';
				car.shift = 0;
				car.shiftTarget = 0;
				car.blocked = 0;
			}
			car.knock = 0;
			car.spinRate = L.clamp(car.spinRate + spinRate, -180, 180);
		}

		slide(car, h) {
			const speed = Math.hypot(car.vx, car.vy);
			if (speed > 0) {
				const keep = Math.max(speed - 900 * h, 0) / speed;
				car.vx *= keep;
				car.vy *= keep;
			}
			car.yaw = L.wrapDeg(car.yaw + car.spinRate * h);
			car.spinRate *= Math.exp(-2.2 * h);
			car.x += car.vx * h;
			car.y += car.vy * h;
			pushFromWalls(car, this.world, this.limits, 1.3);
			car.speed = Math.hypot(car.vx, car.vy);
			car.braking = true;
			if (car.mode !== 'knocked') return;
			car.knock += h;
			if (car.knock > 2.5 && car.speed < 20) this.recover(car);
		}

		// En yakın şeride yumuşakça geri döner; yoldan çok uzaksa enkaz olarak kalır.
		recover(car) {
			const found = R.nearestLane(car.x, car.y, car.yaw);
			if (found.distance > 900) {
				car.mode = 'wreck';
				return false;
			}
			const { segment, s } = found;
			Object.assign(car, { mode: 'drive', i: segment.i, j: segment.j, dir: segment.d, piece: segment.piece, phase: 'segment', s, speed: 0, vx: 0, vy: 0, spinRate: 0 });
			car.nextDir = this.chooseTurn(car.i, car.j, car.dir);
			const p = R.pointAt(car.piece, car.s);
			car.offX = car.x - p.x;
			car.offY = car.y - p.y;
			car.offYaw = L.wrapDeg(car.yaw - p.yaw);
			return true;
		}

		// ---- Yayalar ----
		stepPed(ped, h, ctx, vehicles) {
			// Araç temasları
			for (const v of vehicles) {
				if (Math.abs(v.body.x - ped.x) > 400 || Math.abs(v.body.y - ped.y) > 400) continue;
				for (const c of v.circles) {
					const dx = ped.x - c.x;
					const dy = ped.y - c.y;
					const d = Math.hypot(dx, dy);
					const reach = c.r + PedRadius;
					if (d >= reach) continue;
					const nx = d > 1e-6 ? dx / d : 1;
					const ny = d > 1e-6 ? dy / d : 0;
					const approach = v.body.vx * nx + v.body.vy * ny;
					if (v.tag !== 'civil' && ped.state !== 'down' && v.speed > 220 && approach > 150) {
						ped.state = 'down';
						ped.timer = 4;
						ped.vx = v.body.vx * 0.55 + nx * 180;
						ped.vy = v.body.vy * 0.55 + ny * 180;
						ped.fleeX = nx;
						ped.fleeY = ny;
						ctx.events.push({ type: 'pedHit', id: ped.id, byPlayer: v.tag === 'player', x: ped.x, y: ped.y, speed: v.speed });
					}
					ped.x = c.x + nx * reach;
					ped.y = c.y + ny * reach;
					// Duran bir araca dayanan yaya, aracın yakın ucundan dolaşır.
					if (v.speed < 60 && (ped.state === 'walk' || ped.state === 'cross' || ped.state === 'return')) {
						const yaw = L.toRad(v.body.yaw);
						const sign = (ped.x - v.body.x) * Math.cos(yaw) + (ped.y - v.body.y) * Math.sin(yaw) >= 0 ? 1 : -1;
						ped.x += Math.cos(yaw) * sign * ped.pace * 1.5 * h;
						ped.y += Math.sin(yaw) * sign * ped.pace * 1.5 * h;
					}
				}
			}
			if (ctx.hero) {
				const dx = ped.x - ctx.hero.x;
				const dy = ped.y - ctx.hero.y;
				const d = Math.hypot(dx, dy);
				if (d < PedRadius + L.Hero.radius && d > 1e-6) {
					ped.x = ctx.hero.x + (dx / d) * (PedRadius + L.Hero.radius);
					ped.y = ctx.hero.y + (dy / d) * (PedRadius + L.Hero.radius);
				}
			}
			if (ped.state === 'down') {
				const speed = Math.hypot(ped.vx, ped.vy);
				if (speed > 0) {
					const keep = Math.max(speed - 1200 * h, 0) / speed;
					ped.vx *= keep;
					ped.vy *= keep;
				}
				ped.x += ped.vx * h;
				ped.y += ped.vy * h;
				this.world.pushOut(ped, PedRadius, 0, 180);
				ped.speed = 0;
				ped.timer -= h;
				if (ped.timer <= 0) Object.assign(ped, { state: 'flee', timer: 3 });
				return;
			}
			// Hızla yaklaşan oyuncu veya polis aracından kenara kaçış.
			if (ped.state !== 'flee') {
				for (const v of vehicles) {
					if (v.tag === 'civil' || v.speed < 450) continue;
					const rx = ped.x - v.body.x;
					const ry = ped.y - v.body.y;
					const ux = v.body.vx / v.speed;
					const uy = v.body.vy / v.speed;
					const along = rx * ux + ry * uy;
					const side = -rx * uy + ry * ux;
					if (along > 0 && along < Math.min(1500, v.speed) && Math.abs(side) < 210) {
						const sign = side >= 0 ? 1 : -1;
						Object.assign(ped, { state: 'flee', timer: 0.9, fleeX: -uy * sign, fleeY: ux * sign });
						ctx.events.push({ type: 'pedScared', x: ped.x, y: ped.y });
						break;
					}
				}
			}
			let tx = 0;
			let ty = 0;
			if (ped.state === 'flee') {
				tx = ped.fleeX * 430;
				ty = ped.fleeY * 430;
				ped.timer -= h;
				if (ped.timer <= 0) this.returnToSidewalk(ped);
			} else if (ped.state === 'idle') {
				ped.timer -= h;
				if (ped.timer <= 0) ped.state = 'walk';
			} else if (ped.state === 'wait') {
				ped.timer += h;
				const node = cornerNode(ped.ix, ped.iy, ped.corner);
				const axis = ped.cross.ix !== ped.ix ? 'x' : 'y';
				const green = R.greenElapsed(node.i, node.j, axis, ctx.time);
				if (green >= 0 && green < 3.5) {
					ped.state = 'cross';
					ped.goal = corner(ped.cross.ix, ped.cross.iy, ped.inset, ped.cross.corner);
				} else if (ped.timer > 40) this.walkOn(ped);
			} else {
				const dx = ped.goal.x - ped.x;
				const dy = ped.goal.y - ped.y;
				const d = Math.hypot(dx, dy);
				if (d < 30) this.arrive(ped);
				else {
					const pace = ped.state === 'cross' ? ped.pace * 1.3 : ped.pace;
					tx = (dx / d) * pace;
					ty = (dy / d) * pace;
					if (ped.state === 'walk' && this.random() < 0.035 * h) Object.assign(ped, { state: 'idle', timer: this.random(2, 6) });
				}
			}
			const blend = Math.min(1, (ped.state === 'flee' ? 12 : 8) * h);
			ped.vx += (tx - ped.vx) * blend;
			ped.vy += (ty - ped.vy) * blend;
			const oldX = ped.x;
			const oldY = ped.y;
			ped.x += ped.vx * h;
			ped.y += ped.vy * h;
			if (ped.state === 'flee' || ped.state === 'return') {
				this.world.pushOut(ped, PedRadius, 0, 180);
				const moved = Math.hypot(ped.x - oldX, ped.y - oldY);
				ped.stuck = ped.state === 'return' && moved < 40 * h ? ped.stuck + h : 0;
			}
			ped.x = L.clamp(ped.x, -this.limits.halfExtent, this.limits.halfExtent);
			ped.y = L.clamp(ped.y, -this.limits.halfExtent, this.limits.halfExtent);
			ped.speed = Math.hypot(ped.vx, ped.vy);
			if (ped.speed > 20) {
				ped.yaw = L.wrapDeg(ped.yaw + L.clamp(L.wrapDeg(degrees(ped.vx, ped.vy) - ped.yaw), -420 * h, 420 * h));
				ped.stride += ped.speed * h;
			}
		}

		// Hedef köşeye varınca: karşıya geç, köşeyi dön.
		arrive(ped) {
			if (ped.state === 'return') {
				ped.state = 'walk';
				ped.goal = corner(ped.ix, ped.iy, ped.inset, ped.corner);
				return;
			}
			if (ped.state === 'cross') {
				Object.assign(ped, { ix: ped.cross.ix, iy: ped.cross.iy, corner: ped.cross.corner, cross: null });
				this.walkOn(ped);
				return;
			}
			if (this.random() < 0.3) {
				const options = Crossings[ped.corner].filter(([dx, dy]) => ped.ix + dx >= 0 && ped.ix + dx < Blocks && ped.iy + dy >= 0 && ped.iy + dy < Blocks);
				if (options.length) {
					const [dx, dy, target] = options[this.pick(options.length)];
					Object.assign(ped, { state: 'wait', timer: 0, cross: { ix: ped.ix + dx, iy: ped.iy + dy, corner: target } });
					return;
				}
			}
			this.walkOn(ped);
		}

		walkOn(ped) {
			ped.state = 'walk';
			ped.cross = null;
			ped.corner = (ped.corner + ped.cw + 4) % 4;
			ped.goal = corner(ped.ix, ped.iy, ped.inset, ped.corner);
		}

		// En yakın blok halkasına geri yürür.
		returnToSidewalk(ped) {
			let best = null;
			for (let ix = 0; ix < Blocks; ix++) {
				for (let iy = 0; iy < Blocks; iy++) {
					for (let edge = 0; edge < 4; edge++) {
						const a = corner(ix, iy, ped.inset, edge);
						const b = corner(ix, iy, ped.inset, (edge + 1) % 4);
						const x = L.clamp(ped.x, Math.min(a.x, b.x), Math.max(a.x, b.x));
						const y = L.clamp(ped.y, Math.min(a.y, b.y), Math.max(a.y, b.y));
						const d = Math.hypot(ped.x - x, ped.y - y);
						if (!best || d < best.d) best = { d, ix, iy, edge, x, y };
					}
				}
			}
			Object.assign(ped, {
				state: 'return', ix: best.ix, iy: best.iy, cross: null, stuck: 0,
				corner: ped.cw > 0 ? (best.edge + 1) % 4 : best.edge, goal: { x: best.x, y: best.y },
			});
		}

		// Aynı noktaya gelen yayalar birbirini hafifçe iter.
		separatePeds() {
			for (let a = 0; a < this.peds.length; a++) {
				for (let b = a + 1; b < this.peds.length; b++) {
					const p = this.peds[a];
					const q = this.peds[b];
					const dx = q.x - p.x;
					if (dx > 56 || dx < -56) continue;
					const dy = q.y - p.y;
					const d = Math.hypot(dx, dy);
					if (d >= 56 || d < 1e-6 || p.state === 'down' || q.state === 'down') continue;
					const push = (56 - d) * 0.25;
					p.x -= (dx / d) * push;
					p.y -= (dy / d) * push;
					q.x += (dx / d) * push;
					q.y += (dy / d) * push;
				}
			}
		}
	}

	const ViceTraffic = { Traffic, Body, PedRadius, TrafficSystem, circlesOf, collide, pushFromWalls, sidewalkCorner: corner };
	if (isNode) module.exports = ViceTraffic;
	else root.ViceTraffic = ViceTraffic;
})(typeof self !== 'undefined' ? self : this);
