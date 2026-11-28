// Oyun kuralları ve fizik. Tarayıcıdan bağımsızdır; tests/logic.test.js ile Node'da sınanır.
// Şehir, görev, kayıt ve dokunma kuralları Unreal projesindeki *Logic.h dosyalarından taşınmıştır.
// Birim: santimetre. x ve y yatay, z yukarı. Açılar derece; saat yönü (sağ) pozitif.
(function (root) {
	'use strict';

	const clamp = (v, low, high) => (v < low ? low : v > high ? high : v);
	const toRad = (deg) => (deg * Math.PI) / 180;
	const wrapDeg = (deg) => {
		let d = deg % 360;
		if (d > 180) d -= 360;
		if (d < -180) d += 360;
		return d;
	};
	const approach = (value, target, step) => (value < target ? Math.min(value + step, target) : Math.max(value - step, target));

	// ---- Şehir ----
	const City = {
		blocks: 6,
		blockSize: 6000,
		roadWidth: 1400,
		sidewalkWidth: 400,
	};
	City.pitch = City.blockSize + City.roadWidth;
	City.halfExtent = (City.blocks * City.blockSize + (City.blocks + 1) * City.roadWidth) * 0.5;
	City.roadCenter = (i) => -City.halfExtent + City.roadWidth * 0.5 + i * City.pitch;
	City.blockBounds = (ix, iy) => {
		const minX = -City.halfExtent + City.roadWidth + ix * City.pitch;
		const minY = -City.halfExtent + City.roadWidth + iy * City.pitch;
		return { minX, minY, maxX: minX + City.blockSize, maxY: minY + City.blockSize };
	};
	City.isOnRoad = (x, y) => {
		if (Math.abs(x) > City.halfExtent || Math.abs(y) > City.halfExtent) return false;
		for (let i = 0; i <= City.blocks; i++) {
			if (Math.abs(x - City.roadCenter(i)) <= City.roadWidth * 0.5 || Math.abs(y - City.roadCenter(i)) <= City.roadWidth * 0.5) return true;
		}
		return false;
	};
	City.playerSpawn = () => ({ x: -1200, y: -2200, z: 0, yaw: 0 });
	City.vehicleSpawn = () => ({ x: -350, y: -2200, z: 0, yaw: 90 });
	City.limits = () => ({ halfExtent: City.halfExtent - 50, minZ: -50, maxZ: 5000 });

	function makeRandom(seed) {
		let state = (Math.imul(seed >>> 0, 2654435761) + 0x9e3779b9) >>> 0;
		if (state === 0) state = 1;
		const next = () => {
			state = (state ^ (state << 13)) >>> 0;
			state = (state ^ (state >>> 17)) >>> 0;
			state = (state ^ (state << 5)) >>> 0;
			return state;
		};
		return { next, range: (low, high) => low + (high - low) * ((next() % 10001) / 10000) };
	}

	City.generate = function (seed) {
		const out = [];
		const rnd = makeRandom(seed);
		const half = City.halfExtent;
		const add = (paint, x, y, z, sx, sy, sz, solid, yaw = 0) => out.push({ paint, x, y, z, sx, sy, sz, yaw, solid });
		const palm = (x, y) => {
			add('palmTrunk', x, y, 300, 45, 45, 600, true);
			for (let leaf = 0; leaf < 4; leaf++) add('palmLeaf', x, y, 605 + leaf * 3, 340, 60, 12, false, leaf * 45);
		};
		const nearIntersection = (along) => {
			for (let i = 0; i <= City.blocks; i++) if (Math.abs(along - City.roadCenter(i)) < City.roadWidth * 0.5 + 200) return true;
			return false;
		};
		const towerPaints = ['towerBlue', 'towerSand', 'towerWhite', 'towerPink'];
		const towers = (b) => {
			const inner = City.blockSize - City.sidewalkWidth * 2;
			const gap = 300;
			const lot = (inner - gap) * 0.5;
			for (let lx = 0; lx < 2; lx++) {
				for (let ly = 0; ly < 2; ly++) {
					if (rnd.next() % 100 < 12) continue;
					const sx = rnd.range(1500, lot - 80);
					const sy = rnd.range(1500, lot - 80);
					const x = b.minX + City.sidewalkWidth + lx * (lot + gap) + lot * 0.5;
					const y = b.minY + City.sidewalkWidth + ly * (lot + gap) + lot * 0.5;
					const fromCenter = Math.sqrt(x * x + y * y) / half;
					const boost = Math.max(1 - fromCenter, 0) * 5000;
					const height = rnd.range(1800, 5500) + boost;
					const paint = towerPaints[rnd.next() % 4];
					add(paint, x, y, height * 0.5, sx, sy, height, true);
					for (let band = 1; band <= 3; band++) add('glass', x, y, height * 0.25 * band, sx + 12, sy + 12, 160, false);
					add('roof', x, y, height + 75, sx * 0.6, sy * 0.6, 150, false);
				}
			}
		};

		add('ground', 0, 0, -50, half * 2 + 400, half * 2 + 400, 100, true);
		for (let i = 0; i <= City.blocks; i++) {
			const c = City.roadCenter(i);
			add('road', c, 0, 1, City.roadWidth, half * 2, 2, false);
			add('road', 0, c, 1.5, half * 2, City.roadWidth, 2, false);
			for (let along = -half + 450; along < half; along += 900) {
				if (nearIntersection(along)) continue;
				add('laneMark', c, along, 3, 22, 320, 1, false);
				add('laneMark', along, c, 3, 320, 22, 1, false);
			}
		}
		for (let ix = 0; ix < City.blocks; ix++) {
			for (let iy = 0; iy < City.blocks; iy++) {
				const b = City.blockBounds(ix, iy);
				const cx = (b.minX + b.maxX) * 0.5;
				const cy = (b.minY + b.maxY) * 0.5;
				add('sidewalk', cx, cy, 1, City.blockSize, City.blockSize, 2, false);
				if (ix === 1 && iy === 4) {
					const side = City.blockSize - City.sidewalkWidth * 2;
					add('grass', cx, cy, 2.5, side, side, 2, false);
					palm(cx - 1800, cy - 1800);
					palm(cx + 1800, cy - 1800);
					palm(cx - 1800, cy + 1800);
					palm(cx + 1800, cy + 1800);
				} else if (ix === 5 && iy === 5) {
					for (let row = 0; row < 5; row++) {
						const paint = row % 2 === 0 ? 'containerRed' : 'containerTeal';
						const rowY = b.minY + 900 + row * 1000;
						add(paint, b.maxX - 1100, rowY, 130, 1200, 300, 260, true);
						if (row % 2 === 0) add('containerTeal', b.maxX - 1100, rowY, 390, 1200, 300, 260, true);
					}
				} else if (!(ix === 2 && iy === 2)) {
					towers(b);
				}
				palm(b.minX + 200, b.minY + 200);
				palm(b.maxX - 200, b.minY + 200);
				palm(b.minX + 200, b.maxY - 200);
				palm(b.maxX - 200, b.maxY - 200);
			}
		}
		const edge = half + 50;
		const length = half * 2 + 200;
		add('barrier', edge, 0, 75, 100, length, 150, true);
		add('barrier', -edge, 0, 75, 100, length, 150, true);
		add('barrier', 0, edge, 75, length, 100, 150, true);
		add('barrier', 0, -edge, 75, length, 100, 150, true);
		return out;
	};

	// ---- Çarpışma ----
	// Zeminden yükselen katı parçalar ızgaraya yerleştirilir (hepsi eksene hizalıdır).
	function makeWorld(pieces, cell = 1500) {
		const grid = new Map();
		const boxes = [];
		for (const p of pieces) {
			if (!p.solid || p.z + p.sz * 0.5 <= 5) continue;
			const box = { minX: p.x - p.sx * 0.5, maxX: p.x + p.sx * 0.5, minY: p.y - p.sy * 0.5, maxY: p.y + p.sy * 0.5, minZ: p.z - p.sz * 0.5, maxZ: p.z + p.sz * 0.5 };
			boxes.push(box);
			for (let gx = Math.floor(box.minX / cell); gx <= Math.floor(box.maxX / cell); gx++) {
				for (let gy = Math.floor(box.minY / cell); gy <= Math.floor(box.maxY / cell); gy++) {
					const key = gx + ':' + gy;
					if (!grid.has(key)) grid.set(key, []);
					grid.get(key).push(box);
				}
			}
		}
		const near = (minX, minY, maxX, maxY) => {
			const found = new Set();
			for (let gx = Math.floor(minX / cell); gx <= Math.floor(maxX / cell); gx++) {
				for (let gy = Math.floor(minY / cell); gy <= Math.floor(maxY / cell); gy++) {
					const list = grid.get(gx + ':' + gy);
					if (list) for (const b of list) found.add(b);
				}
			}
			return found;
		};
		// Dairenin katı kutulardan dışarı itilmesi. Dönen normal listesi hız düzeltmesinde kullanılır.
		const pushOut = (circle, radius, feetZ, height) => {
			const normals = [];
			for (const b of near(circle.x - radius, circle.y - radius, circle.x + radius, circle.y + radius)) {
				if (b.maxZ <= feetZ + 45 || b.minZ >= feetZ + height) continue;
				const qx = clamp(circle.x, b.minX, b.maxX);
				const qy = clamp(circle.y, b.minY, b.maxY);
				let dx = circle.x - qx;
				let dy = circle.y - qy;
				const d2 = dx * dx + dy * dy;
				if (d2 >= radius * radius) continue;
				let nx;
				let ny;
				let depth;
				if (d2 > 1e-6) {
					const d = Math.sqrt(d2);
					nx = dx / d;
					ny = dy / d;
					depth = radius - d;
				} else {
					const options = [[circle.x - b.minX, -1, 0], [b.maxX - circle.x, 1, 0], [circle.y - b.minY, 0, -1], [b.maxY - circle.y, 0, 1]];
					options.sort((a, c) => a[0] - c[0]);
					nx = options[0][1];
					ny = options[0][2];
					depth = options[0][0] + radius;
				}
				circle.x += nx * depth;
				circle.y += ny * depth;
				normals.push({ x: nx, y: ny });
			}
			return normals;
		};
		const isFree = (x, y, radius, feetZ = 0, height = 184) => {
			const probe = { x, y };
			return pushOut(probe, radius, feetZ, height).length === 0;
		};
		// a -> b doğrusu bir kutuya çarpıyorsa 0..1 arasında ilk temas oranı, yoksa 1.
		// minFootprint: bundan ince engeller (ör. palmiye gövdesi) yok sayılır.
		const rayHit = (a, b, minFootprint = 0) => {
			let best = 1;
			for (const box of near(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y))) {
				if (box.maxX - box.minX < minFootprint && box.maxY - box.minY < minFootprint) continue;
				let enter = 0;
				let exit = 1;
				let miss = false;
				for (const [o, d, low, high] of [[a.x, b.x - a.x, box.minX, box.maxX], [a.y, b.y - a.y, box.minY, box.maxY], [a.z, b.z - a.z, box.minZ, box.maxZ]]) {
					if (Math.abs(d) < 1e-9) {
						if (o < low || o > high) miss = true;
						continue;
					}
					let t0 = (low - o) / d;
					let t1 = (high - o) / d;
					if (t0 > t1) [t0, t1] = [t1, t0];
					enter = Math.max(enter, t0);
					exit = Math.min(exit, t1);
				}
				if (!miss && enter <= exit && enter < best) best = enter;
			}
			return best;
		};
		return { boxes, pushOut, isFree, rayHit };
	}

	// ---- Karakter ----
	const Hero = { radius: 34, height: 184, jog: 450, sprint: 750, jump: 520, gravity: 980, accel: 2048, brake: 2000, airControl: 0.3, turnRate: 540 };

	function createHero(pose) {
		return { x: pose.x, y: pose.y, z: Math.max(pose.z, 0), yaw: pose.yaw, vx: 0, vy: 0, vz: 0, onGround: pose.z <= 0, stride: 0 };
	}

	// input: { moveX (sağ +), moveY (ileri +), sprint, jump }
	// obstacles: karakterin içinden geçemeyeceği hareketli daireler [{ x, y, r, top }]
	function stepHero(hero, input, viewYaw, dt, world, limits, obstacles = []) {
		let mx = input.moveX || 0;
		let my = input.moveY || 0;
		const length = Math.hypot(mx, my);
		if (length > 1) {
			mx /= length;
			my /= length;
		}
		const speed = input.sprint ? Hero.sprint : Hero.jog;
		const yaw = toRad(viewYaw);
		const tx = (Math.cos(yaw) * my - Math.sin(yaw) * mx) * speed;
		const ty = (Math.sin(yaw) * my + Math.cos(yaw) * mx) * speed;
		const moving = length > 1e-3;
		if (input.jump && hero.onGround) {
			hero.vz = Hero.jump;
			hero.onGround = false;
		}
		const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
		const h = dt / steps;
		for (let i = 0; i < steps; i++) {
			const rate = hero.onGround ? (moving ? Hero.accel : Hero.brake) : moving ? Hero.accel * Hero.airControl : 0;
			const dvx = tx - hero.vx;
			const dvy = ty - hero.vy;
			const dv = Math.hypot(dvx, dvy);
			if (dv > 0 && rate > 0) {
				const k = Math.min(1, (rate * h) / dv);
				hero.vx += dvx * k;
				hero.vy += dvy * k;
			}
			if (!hero.onGround) hero.vz -= Hero.gravity * h;
			hero.z += hero.vz * h;
			if (hero.z <= 0) {
				hero.z = 0;
				hero.vz = 0;
				hero.onGround = true;
			}
			hero.x += hero.vx * h;
			hero.y += hero.vy * h;
			const normals = world.pushOut(hero, Hero.radius, hero.z, Hero.height);
			for (const o of obstacles) {
				if (hero.z >= o.top) continue;
				const dx = hero.x - o.x;
				const dy = hero.y - o.y;
				const reach = o.r + Hero.radius;
				const distance = Math.hypot(dx, dy);
				if (distance >= reach || distance < 1e-6) continue;
				hero.x = o.x + (dx / distance) * reach;
				hero.y = o.y + (dy / distance) * reach;
				normals.push({ x: dx / distance, y: dy / distance });
			}
			for (const n of normals) {
				const into = hero.vx * n.x + hero.vy * n.y;
				if (into < 0) {
					hero.vx -= into * n.x;
					hero.vy -= into * n.y;
				}
			}
			hero.x = clamp(hero.x, -limits.halfExtent, limits.halfExtent);
			hero.y = clamp(hero.y, -limits.halfExtent, limits.halfExtent);
		}
		const ground = Math.hypot(hero.vx, hero.vy);
		if (ground > 10) {
			const wanted = (Math.atan2(hero.vy, hero.vx) * 180) / Math.PI;
			const turn = clamp(wrapDeg(wanted - hero.yaw), -Hero.turnRate * dt, Hero.turnRate * dt);
			hero.yaw = wrapDeg(hero.yaw + turn);
			hero.stride += ground * dt;
		}
		return hero;
	}

	// ---- Araç ----
	const Car = {
		length: 460, width: 200, wheelBase: 280, accel: 950, reverseAccel: 550, brake: 2200, handbrake: 1300,
		maxSpeed: 4400, maxReverse: 1200, grip: 9, driftGrip: 1.6, maxSteer: 34, circles: [-135, 0, 135], radius: 108,
		maxExitKmh: 10, reach: 400,
	};

	function createCar(pose) {
		return { x: pose.x, y: pose.y, yaw: pose.yaw, vx: 0, vy: 0, steer: 0, roll: 0 };
	}

	const forwardSpeed = (car) => car.vx * Math.cos(toRad(car.yaw)) + car.vy * Math.sin(toRad(car.yaw));
	const speedKmh = (car) => Math.abs(forwardSpeed(car)) * 0.036;
	const canExit = (kmh) => Math.abs(kmh) <= Car.maxExitKmh;

	// input: { throttle 0..1, brake 0..1, steer -1..1, handbrake }
	function stepCar(car, input, dt, world, limits) {
		const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
		const h = dt / steps;
		let hit = false;
		for (let i = 0; i < steps; i++) {
			let yaw = toRad(car.yaw);
			let fx = Math.cos(yaw);
			let fy = Math.sin(yaw);
			let vf = car.vx * fx + car.vy * fy;
			const vr = -car.vx * fy + car.vy * fx;
			const throttle = clamp(input.throttle || 0, 0, 1);
			const brake = clamp(input.brake || 0, 0, 1);
			if (throttle > 0) {
				if (vf < -30) vf = approach(vf, 0, Car.brake * throttle * h);
				else vf += Car.accel * throttle * Math.max(0, 1 - (vf / Car.maxSpeed) ** 2) * h;
			}
			if (brake > 0) {
				if (vf > 30) vf = approach(vf, 0, Car.brake * brake * h);
				else if (throttle === 0) vf = Math.max(vf - Car.reverseAccel * brake * h, -Car.maxReverse);
			}
			if (input.handbrake) vf = approach(vf, 0, Car.handbrake * h);
			if (throttle === 0 && brake === 0) vf = approach(vf, 0, (60 + Math.abs(vf) * 0.25) * h);

			const limit = Car.maxSteer / (1 + Math.abs(vf) / 1800);
			car.steer = approach(car.steer, clamp(input.steer || 0, -1, 1) * limit, 180 * h);
			let yawRate = (vf / Car.wheelBase) * Math.tan(toRad(car.steer)) * (input.handbrake ? 1.35 : 1);
			yawRate = clamp(yawRate, -2.6, 2.6);
			const wx = fx * vf - fy * vr;
			const wy = fy * vf + fx * vr;
			car.yaw = wrapDeg(car.yaw + (yawRate * h * 180) / Math.PI);
			yaw = toRad(car.yaw);
			fx = Math.cos(yaw);
			fy = Math.sin(yaw);
			const nf = wx * fx + wy * fy;
			const nr = (-wx * fy + wy * fx) * Math.exp(-(input.handbrake ? Car.driftGrip : Car.grip) * h);
			car.vx = fx * nf - fy * nr;
			car.vy = fy * nf + fx * nr;
			car.x += car.vx * h;
			car.y += car.vy * h;
			for (const offset of Car.circles) {
				const circle = { x: car.x + fx * offset, y: car.y + fy * offset };
				const before = { x: circle.x, y: circle.y };
				const normals = world.pushOut(circle, Car.radius, 0, 150);
				if (!normals.length) continue;
				hit = true;
				car.x += circle.x - before.x;
				car.y += circle.y - before.y;
				for (const n of normals) {
					const into = car.vx * n.x + car.vy * n.y;
					if (into < 0) {
						car.vx -= 1.2 * into * n.x;
						car.vy -= 1.2 * into * n.y;
					}
				}
			}
			car.x = clamp(car.x, -limits.halfExtent, limits.halfExtent);
			car.y = clamp(car.y, -limits.halfExtent, limits.halfExtent);
			car.roll += (nf * h) / 36;
		}
		return hit;
	}

	// İnilecek ilk boş nokta: sol (sürücü), sağ, arka, ön. blocked(x, y): başka araç gibi hareketli engeller.
	function findExitSpot(car, world, limits, blocked) {
		const yaw = toRad(car.yaw);
		const f = { x: Math.cos(yaw), y: Math.sin(yaw) };
		const r = { x: -f.y, y: f.x };
		for (const [dir, distance] of [[r, -230], [r, 230], [f, -390], [f, 390]]) {
			const x = car.x + dir.x * distance;
			const y = car.y + dir.y * distance;
			if (Math.abs(x) <= limits.halfExtent && Math.abs(y) <= limits.halfExtent && world.isFree(x, y, 36) && !(blocked && blocked(x, y))) return { x, y };
		}
		return null;
	}

	// Aracın karakter için engel sayılan daireleri.
	function carObstacles(car) {
		const yaw = toRad(car.yaw);
		return Car.circles.map((offset) => ({ x: car.x + Math.cos(yaw) * offset, y: car.y + Math.sin(yaw) * offset, r: Car.radius - 10, top: 140 }));
	}

	// ---- Kamera ----
	// Hedefin arkasında duran kamera; araya bina girerse öne çekilir.
	function followCamera(target, yawDeg, pitchDeg, distance, side, world) {
		const yaw = toRad(yawDeg);
		const pitch = toRad(pitchDeg);
		const forward = { x: Math.cos(pitch) * Math.cos(yaw), y: Math.cos(pitch) * Math.sin(yaw), z: Math.sin(pitch) };
		let ex = target.x - forward.x * distance - Math.sin(yaw) * side;
		let ey = target.y - forward.y * distance + Math.cos(yaw) * side;
		let ez = target.z - forward.z * distance;
		const t = world.rayHit(target, { x: ex, y: ey, z: ez }, 150);
		if (t < 1) {
			const length = Math.hypot(ex - target.x, ey - target.y, ez - target.z);
			const keep = Math.max(t * length - 30, 40) / length;
			ex = target.x + (ex - target.x) * keep;
			ey = target.y + (ey - target.y) * keep;
			ez = target.z + (ez - target.z) * keep;
		}
		ez = Math.max(ez, 30);
		return { eye: { x: ex, y: ey, z: ez }, forward };
	}

	// ---- Görevler ----
	const State = { locked: 0, available: 1, active: 2, completed: 3 };
	const objectiveTypes = ['reach_foot', 'enter_vehicle', 'drive_to'];

	function parseMissions(data) {
		if (!data || data.version !== 1 || !Array.isArray(data.missions)) return { error: 'Desteklenmeyen görev dosyası.' };
		const defs = [];
		for (const m of data.missions) {
			if (!m || typeof m !== 'object') return { error: 'Görev girdisi nesne değil.' };
			if (!m.start) return { error: `'${m.id}' için başlangıç konumu yok.` };
			const objectives = [];
			for (const o of m.objectives || []) {
				if (!objectiveTypes.includes(o.type)) return { error: `'${m.id}' içinde bilinmeyen hedef türü: ${o.type}` };
				objectives.push({ type: o.type, text: o.text || '', x: o.x || 0, y: o.y || 0, radius: o.radius || 0, timeLimit: o.timeLimit || 0 });
			}
			defs.push({ id: m.id || '', type: m.type || '', title: m.title || m.id, description: m.description || '', prerequisite: m.prerequisite || '', reward: m.reward || 0, startX: m.start.x, startY: m.start.y, objectives });
		}
		return { defs };
	}

	function validateDefs(defs) {
		if (!defs.length) return 'gorev listesi bos';
		const ids = new Set();
		for (const d of defs) {
			if (!d.id) return 'bos gorev kimligi';
			if (ids.has(d.id)) return 'tekrar eden gorev kimligi: ' + d.id;
			ids.add(d.id);
			if (!(d.reward >= 0)) return 'negatif odul: ' + d.id;
			if (!Number.isFinite(d.startX) || !Number.isFinite(d.startY)) return 'gecersiz baslangic konumu: ' + d.id;
			if (!d.objectives.length) return 'hedefsiz gorev: ' + d.id;
			for (const g of d.objectives) {
				if (g.type !== 'enter_vehicle' && (!(g.radius > 0) || !Number.isFinite(g.x) || !Number.isFinite(g.y))) return 'gecersiz hedef alani: ' + d.id;
				if (!(g.timeLimit >= 0)) return 'gecersiz sure siniri: ' + d.id;
			}
		}
		for (const d of defs) {
			let current = d.prerequisite;
			let steps = 0;
			while (current) {
				const found = defs.find((o) => o.id === current);
				if (!found) return 'bilinmeyen on kosul: ' + current;
				if (++steps > defs.length || found.id === d.id) return 'on kosul dongusu: ' + d.id;
				current = found.prerequisite;
			}
		}
		return '';
	}

	class MissionBook {
		constructor() {
			this.defs = [];
			this.progress = [];
		}
		load(defs) {
			const error = validateDefs(defs);
			if (!error) {
				this.defs = defs;
				this.reset();
			}
			return error;
		}
		reset() {
			this.progress = this.defs.map((d) => ({ id: d.id, state: State.locked, objectiveIndex: 0, elapsed: 0 }));
			this.refreshLocks();
		}
		def(id) {
			return this.defs.find((d) => d.id === id) || null;
		}
		progressOf(id) {
			return this.progress.find((p) => p.id === id) || null;
		}
		active() {
			return this.progress.find((p) => p.state === State.active) || null;
		}
		activeObjective() {
			const a = this.active();
			return a ? this.def(a.id).objectives[a.objectiveIndex] || null : null;
		}
		canStart(id) {
			const p = this.progressOf(id);
			return !!p && p.state === State.available && !this.active();
		}
		start(id) {
			if (!this.canStart(id)) return false;
			Object.assign(this.progressOf(id), { state: State.active, objectiveIndex: 0, elapsed: 0 });
			return true;
		}
		static satisfied(goal, player) {
			if (goal.type === 'enter_vehicle') return player.inVehicle;
			if (player.inVehicle !== (goal.type === 'drive_to')) return false;
			const dx = player.x - goal.x;
			const dy = player.y - goal.y;
			return dx * dx + dy * dy <= goal.radius * goal.radius;
		}
		update(player, dt) {
			const goal = this.activeObjective();
			if (!goal) return { event: null };
			const entry = this.active();
			const def = this.def(entry.id);
			entry.elapsed += clamp(Number.isFinite(dt) ? dt : 0, 0, 0.5);
			if (MissionBook.satisfied(goal, player)) {
				entry.objectiveIndex++;
				entry.elapsed = 0;
				if (entry.objectiveIndex >= def.objectives.length) {
					entry.state = State.completed;
					this.refreshLocks();
					return { event: 'completed', id: entry.id, reward: def.reward };
				}
				return { event: 'objective', id: entry.id };
			}
			if (goal.timeLimit > 0 && entry.elapsed > goal.timeLimit) {
				Object.assign(entry, { state: State.available, objectiveIndex: 0, elapsed: 0 });
				return { event: 'failed', id: entry.id };
			}
			return { event: null };
		}
		// Etkin görevi iptal eder (ör. polise yakalanınca); görev yeniden alınabilir.
		abort() {
			const entry = this.active();
			if (!entry) return null;
			Object.assign(entry, { state: State.available, objectiveIndex: 0, elapsed: 0 });
			return entry.id;
		}
		export() {
			return this.progress.map((p) => ({ ...p }));
		}
		prerequisiteDone(def) {
			if (!def.prerequisite) return true;
			const p = this.progressOf(def.prerequisite);
			return !!p && p.state === State.completed;
		}
		refreshLocks() {
			this.progress.forEach((p, i) => {
				const done = this.prerequisiteDone(this.defs[i]);
				if (p.state === State.locked && done) p.state = State.available;
				else if (p.state === State.available && !done) p.state = State.locked;
			});
		}
		// Bilinmeyen kimlikler yok sayılır; tutarsız durumlar düzeltilir.
		import(saved) {
			this.reset();
			for (const item of Array.isArray(saved) ? saved : []) {
				const p = item && this.progressOf(item.id);
				if (!p) continue;
				if (item.state === State.completed) p.state = State.completed;
				else if (item.state === State.active) {
					const count = this.def(p.id).objectives.length;
					if (Number.isInteger(item.objectiveIndex) && item.objectiveIndex >= 0 && item.objectiveIndex < count) {
						Object.assign(p, { state: State.active, objectiveIndex: item.objectiveIndex, elapsed: Number.isFinite(item.elapsed) && item.elapsed > 0 ? item.elapsed : 0 });
					}
				}
			}
			let changed = true;
			while (changed) {
				changed = false;
				this.progress.forEach((p, i) => {
					if ((p.state === State.active || p.state === State.completed) && !this.prerequisiteDone(this.defs[i])) {
						Object.assign(p, { state: State.locked, objectiveIndex: 0, elapsed: 0 });
						changed = true;
					}
				});
			}
			let seen = false;
			for (const p of this.progress) {
				if (p.state !== State.active) continue;
				if (seen) Object.assign(p, { state: State.locked, objectiveIndex: 0, elapsed: 0 });
				seen = true;
			}
			this.refreshLocks();
		}
	}

	const typeLabels = { main: 'Ana Görev', side: 'Yan Görev', race: 'Yarış Görevi', timed: 'Zamanlı Görev' };
	const typeLabel = (type) => typeLabels[type] || 'Görev';

	function heading(viewYaw, from, to) {
		const delta = wrapDeg((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI - viewYaw);
		if (Math.abs(delta) <= 35) return 'İleride';
		if (Math.abs(delta) >= 145) return 'Arkada';
		return delta > 0 ? 'Sağda' : 'Solda';
	}

	function describeTarget(viewYaw, from, to) {
		const meters = Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 100);
		const distance = meters >= 1000 ? (meters / 1000).toFixed(1) + ' km' : meters + ' m';
		return distance + ' | ' + heading(viewYaw, from, to);
	}

	// ---- Kayıt ----
	// "wanted" (aranma puanı) ve "waypoint" (GPS hedefi) sonradan eklenen, isteğe bağlı alanlardır.
	const Save = { version: 1, maxMoney: 999999999999, maxHeat: 25 };

	function addMoney(balance, reward) {
		const base = clamp(Number.isFinite(balance) ? balance : 0, 0, Save.maxMoney);
		return reward > 0 ? Math.min(base + reward, Save.maxMoney) : base;
	}

	const poseValid = (p, limits) =>
		!!p && [p.x, p.y, p.z, p.yaw].every(Number.isFinite) && Math.abs(p.x) <= limits.halfExtent && Math.abs(p.y) <= limits.halfExtent && p.z >= limits.minZ && p.z <= limits.maxZ;

	// Kaydı doğrular ve yerinde onarır: 'ok' | 'repaired' | 'incompatible'
	function sanitizeSave(save, limits) {
		if (!save || typeof save !== 'object' || save.version !== Save.version) return 'incompatible';
		let repaired = false;
		const fix = (condition, apply) => {
			if (condition) {
				apply();
				repaired = true;
			}
		};
		fix(!Number.isInteger(save.money) || save.money < 0, () => (save.money = 0));
		fix(save.money > Save.maxMoney, () => (save.money = Save.maxMoney));
		fix(!poseValid(save.player, limits), () => (save.player = City.playerSpawn()));
		fix(typeof save.hasVehicle !== 'boolean', () => (save.hasVehicle = false));
		fix(save.hasVehicle && !poseValid(save.vehicle, limits), () => (save.vehicle = City.vehicleSpawn()));
		fix(typeof save.inVehicle !== 'boolean' || (save.inVehicle && !save.hasVehicle), () => (save.inVehicle = false));
		fix(!Array.isArray(save.missions), () => (save.missions = []));
		if (save.wanted !== undefined) {
			fix(!Number.isFinite(save.wanted) || save.wanted < 0, () => (save.wanted = 0));
			fix(save.wanted > Save.maxHeat, () => (save.wanted = Save.maxHeat));
		}
		if (save.waypoint !== undefined && save.waypoint !== null) {
			const w = save.waypoint;
			fix(!w || !Number.isFinite(w.x) || !Number.isFinite(w.y) || Math.abs(w.x) > limits.halfExtent || Math.abs(w.y) > limits.halfExtent, () => (save.waypoint = null));
		}
		return repaired ? 'repaired' : 'ok';
	}

	// ---- Dokunmatik kontroller ----
	// Yerleşim 1080 birim yükseklik referansına göredir ve ekran yüksekliğiyle ölçeklenir.
	const buttonSpecs = {
		pause: { anchor: 'tl', x: 370, y: 75, r: 48, foot: true, car: true },
		map: { anchor: 'tl', x: 170, y: 170, r: 130, foot: true, car: true },
		jump: { anchor: 'br', x: 150, y: 200, r: 88, foot: true, car: false },
		sprint: { anchor: 'br', x: 360, y: 140, r: 76, foot: true, car: false },
		interact: { anchor: 'br', x: 160, y: 475, r: 82, foot: true, car: true },
		gas: { anchor: 'br', x: 150, y: 225, r: 108, foot: false, car: true },
		brake: { anchor: 'br', x: 400, y: 150, r: 92, foot: false, car: true },
		handbrake: { anchor: 'br', x: 410, y: 380, r: 66, foot: false, car: true },
		camera: { anchor: 'tr', x: 100, y: 340, r: 58, foot: false, car: true },
		exit: { anchor: 'tr', x: 260, y: 340, r: 58, foot: false, car: true },
	};
	const buttonNames = Object.keys(buttonSpecs);

	class TouchRouter {
		constructor() {
			this.width = 1920;
			this.height = 1080;
			this.mode = 'foot';
			this.interactAvailable = false;
			this.pointers = new Map();
			this.pressed = new Set();
			this.lookX = 0;
			this.lookY = 0;
		}
		setScreen(width, height) {
			this.width = width;
			this.height = height;
		}
		get scale() {
			return this.height > 0 ? this.height / 1080 : 1;
		}
		get stickRadius() {
			return 150 * this.scale;
		}
		setMode(mode) {
			if (mode !== this.mode) {
				this.mode = mode;
				this.releaseAll();
			}
		}
		setInteractAvailable(available) {
			this.interactAvailable = available;
			if (!available) {
				for (const p of this.pointers.values()) if (p.role === 'button' && p.button === 'interact') p.role = 'idle';
				this.pressed.delete('interact');
			}
		}
		visible(name) {
			const spec = buttonSpecs[name];
			return (this.mode === 'foot' ? spec.foot : spec.car) && (name !== 'interact' || this.interactAvailable);
		}
		radius(name) {
			return buttonSpecs[name].r * this.scale;
		}
		center(name) {
			const spec = buttonSpecs[name];
			const s = this.scale;
			return {
				x: spec.anchor[1] === 'r' ? this.width - spec.x * s : spec.x * s,
				y: spec.anchor[0] === 'b' ? this.height - spec.y * s : spec.y * s,
			};
		}
		role(role) {
			for (const p of this.pointers.values()) if (p.role === role) return p;
			return null;
		}
		stickCenter() {
			const p = this.role('stick');
			return p ? { x: p.startX, y: p.startY } : { x: 260 * this.scale, y: this.height - 250 * this.scale };
		}
		knobOffset() {
			const p = this.role('stick');
			if (!p) return { x: 0, y: 0 };
			let x = p.x - p.startX;
			let y = this.mode === 'car' ? 0 : p.y - p.startY;
			const length = Math.hypot(x, y);
			if (length > this.stickRadius) {
				x *= this.stickRadius / length;
				y *= this.stickRadius / length;
			}
			return { x, y };
		}
		start(id, x, y) {
			this.end(id);
			const pointer = { startX: x, startY: y, x, y, role: 'idle', button: null };
			const hit = buttonNames.find((name) => {
				if (!this.visible(name)) return false;
				const c = this.center(name);
				return Math.hypot(x - c.x, y - c.y) <= this.radius(name);
			});
			if (hit) {
				pointer.role = 'button';
				pointer.button = hit;
				this.pressed.add(hit);
			} else if (x < this.width * 0.45 && y > this.height * 0.3 && !this.role('stick')) {
				pointer.role = 'stick';
			} else if (!this.role('look')) {
				pointer.role = 'look';
			}
			this.pointers.set(id, pointer);
		}
		move(id, x, y) {
			const p = this.pointers.get(id);
			if (!p) return;
			if (p.role === 'look') {
				this.lookX += x - p.x;
				this.lookY += y - p.y;
			}
			p.x = x;
			p.y = y;
		}
		end(id) {
			this.pointers.delete(id);
		}
		releaseAll() {
			this.pointers.clear();
			this.pressed.clear();
			this.lookX = 0;
			this.lookY = 0;
		}
		static deadZone(dx, dy, radius, dead) {
			const length = Math.hypot(dx, dy);
			if (!(radius > 0) || !(length > 0)) return { x: 0, y: 0 };
			const magnitude = Math.min(length / radius, 1);
			if (magnitude <= dead) return { x: 0, y: 0 };
			const scaled = (magnitude - dead) / (1 - dead);
			return { x: (dx / length) * scaled, y: (dy / length) * scaled };
		}
		moveAxis() {
			const p = this.role('stick');
			if (this.mode !== 'foot' || !p) return { x: 0, y: 0 };
			const axis = TouchRouter.deadZone(p.x - p.startX, p.y - p.startY, this.stickRadius, 0.12);
			return { x: axis.x, y: 0 - axis.y };
		}
		steerAxis() {
			const p = this.role('stick');
			if (this.mode !== 'car' || !p) return 0;
			const axis = TouchRouter.deadZone(p.x - p.startX, 0, this.stickRadius, 0.08).x;
			const magnitude = Math.abs(axis);
			return Math.sign(axis) * magnitude * (0.55 + 0.45 * magnitude);
		}
		held(name) {
			for (const p of this.pointers.values()) if (p.role === 'button' && p.button === name) return true;
			return false;
		}
		consume(name) {
			return this.pressed.delete(name);
		}
		consumeLook() {
			const result = { x: this.lookX, y: this.lookY };
			this.lookX = 0;
			this.lookY = 0;
			return result;
		}
	}

	const ViceLogic = {
		clamp, toRad, wrapDeg, approach, makeRandom, City, makeWorld, Hero, createHero, stepHero, Car, createCar, forwardSpeed, speedKmh, canExit, stepCar,
		findExitSpot, carObstacles, followCamera, State, parseMissions, MissionBook, typeLabel, heading, describeTarget, Save, addMoney,
		sanitizeSave, TouchRouter, buttonNames, buttonSpecs,
	};
	if (typeof module !== 'undefined' && module.exports) module.exports = ViceLogic;
	else root.ViceLogic = ViceLogic;
})(typeof self !== 'undefined' ? self : this);
