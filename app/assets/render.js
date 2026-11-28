// WebGL1 çizim katmanı. Oyun birimi cm, çizim birimi metre.
// Eksenler: GL x = oyun x, GL y = oyun z (yukarı), GL z = oyun y.
(function (root) {
	'use strict';

	const CM = 0.01;
	const toRad = (d) => (d * Math.PI) / 180;

	// ---------------------------------------------------------------- Matris
	const Mat = {
		identity: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
		multiply(a, b) {
			const o = new Float32Array(16);
			for (let c = 0; c < 4; c++) {
				for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
			}
			return o;
		},
		chain(...list) {
			return list.reduce((acc, m) => Mat.multiply(acc, m));
		},
		translate(x, y, z) {
			const m = Mat.identity();
			m[12] = x;
			m[13] = y;
			m[14] = z;
			return m;
		},
		scale(x, y, z) {
			const m = Mat.identity();
			m[0] = x;
			m[5] = y;
			m[10] = z;
			return m;
		},
		rotateY(a) {
			const c = Math.cos(a);
			const s = Math.sin(a);
			return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
		},
		rotateZ(a) {
			const c = Math.cos(a);
			const s = Math.sin(a);
			return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
		},
		rotateX(a) {
			const c = Math.cos(a);
			const s = Math.sin(a);
			return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
		},
		perspective(fovy, aspect, near, far) {
			const f = 1 / Math.tan(fovy / 2);
			return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
		},
		lookAt(eye, target) {
			const z = normalize([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
			const x = normalize(cross([0, 1, 0], z));
			const y = cross(z, x);
			return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
		},
		invert(m) {
			const o = new Float32Array(16);
			const a = Array.from(m);
			const b = [
				a[0] * a[5] - a[1] * a[4], a[0] * a[6] - a[2] * a[4], a[0] * a[7] - a[3] * a[4], a[1] * a[6] - a[2] * a[5],
				a[1] * a[7] - a[3] * a[5], a[2] * a[7] - a[3] * a[6], a[8] * a[13] - a[9] * a[12], a[8] * a[14] - a[10] * a[12],
				a[8] * a[15] - a[11] * a[12], a[9] * a[14] - a[10] * a[13], a[9] * a[15] - a[11] * a[13], a[10] * a[15] - a[11] * a[14],
			];
			const det = b[0] * b[11] - b[1] * b[10] + b[2] * b[9] + b[3] * b[8] - b[4] * b[7] + b[5] * b[6];
			if (!det) return Mat.identity();
			const d = 1 / det;
			o[0] = (a[5] * b[11] - a[6] * b[10] + a[7] * b[9]) * d;
			o[1] = (a[2] * b[10] - a[1] * b[11] - a[3] * b[9]) * d;
			o[2] = (a[13] * b[5] - a[14] * b[4] + a[15] * b[3]) * d;
			o[3] = (a[10] * b[4] - a[9] * b[5] - a[11] * b[3]) * d;
			o[4] = (a[6] * b[8] - a[4] * b[11] - a[7] * b[7]) * d;
			o[5] = (a[0] * b[11] - a[2] * b[8] + a[3] * b[7]) * d;
			o[6] = (a[14] * b[2] - a[12] * b[5] - a[15] * b[1]) * d;
			o[7] = (a[8] * b[5] - a[10] * b[2] + a[11] * b[1]) * d;
			o[8] = (a[4] * b[10] - a[5] * b[8] + a[7] * b[6]) * d;
			o[9] = (a[1] * b[8] - a[0] * b[10] - a[3] * b[6]) * d;
			o[10] = (a[12] * b[4] - a[13] * b[2] + a[15] * b[0]) * d;
			o[11] = (a[9] * b[2] - a[8] * b[4] - a[11] * b[0]) * d;
			o[12] = (a[5] * b[7] - a[4] * b[9] - a[6] * b[6]) * d;
			o[13] = (a[0] * b[9] - a[1] * b[7] + a[2] * b[6]) * d;
			o[14] = (a[13] * b[1] - a[12] * b[3] - a[14] * b[0]) * d;
			o[15] = (a[8] * b[3] - a[9] * b[1] + a[10] * b[0]) * d;
			return o;
		},
	};
	function normalize(v) {
		const l = Math.hypot(v[0], v[1], v[2]) || 1;
		return [v[0] / l, v[1] / l, v[2] / l];
	}
	function cross(a, b) {
		return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	}
	function dot(a, b) {
		return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	}

	// ---------------------------------------------------------------- Ağ oluşturucu
	const MAT = { plain: 0, facade: 1, asphalt: 2, glass: 3, emissive: 4, tiles: 5, water: 6, foliage: 7, plaza: 8, ridged: 9, shadow: 10, paint: 11 };
	const STRIDE = 10;

	class MeshBuilder {
		constructor() {
			this.data = [];
		}
		vertex(p, n, c, m) {
			this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], m);
		}
		tri(a, b, c, color, mat, normal) {
			const n = normal || normalize(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
			this.vertex(a, n, color, mat);
			this.vertex(b, n, color, mat);
			this.vertex(c, n, color, mat);
		}
		quad(a, b, c, d, color, mat, normal) {
			this.tri(a, b, c, color, mat, normal);
			this.tri(a, c, d, color, mat, normal);
		}
		// Merkez ve tam boyut (metre); yaw dikey eksen etrafında.
		box(cx, cy, cz, sx, sy, sz, color, mat = MAT.plain, yaw = 0, topOnly = false) {
			const c = Math.cos(yaw);
			const s = Math.sin(yaw);
			const P = (lx, ly, lz) => [cx + lx * c - lz * s, cy + ly, cz + lx * s + lz * c];
			const N = (lx, ly, lz) => [lx * c - lz * s, ly, lx * s + lz * c];
			const x = sx / 2;
			const y = sy / 2;
			const z = sz / 2;
			this.quad(P(-x, y, -z), P(-x, y, z), P(x, y, z), P(x, y, -z), color, mat, N(0, 1, 0));
			if (topOnly) return;
			this.quad(P(x, -y, -z), P(x, y, -z), P(x, y, z), P(x, -y, z), color, mat, N(1, 0, 0));
			this.quad(P(-x, -y, z), P(-x, y, z), P(-x, y, -z), P(-x, -y, -z), color, mat, N(-1, 0, 0));
			this.quad(P(x, -y, z), P(x, y, z), P(-x, y, z), P(-x, -y, z), color, mat, N(0, 0, 1));
			this.quad(P(-x, -y, -z), P(-x, y, -z), P(x, y, -z), P(x, -y, -z), color, mat, N(0, 0, -1));
			this.quad(P(-x, -y, -z), P(x, -y, -z), P(x, -y, z), P(-x, -y, z), color, mat, N(0, -1, 0));
		}
		// Dikey çokgen prizma.
		prism(cx, cz, y0, y1, r0, r1, sides, color, mat = MAT.plain, caps = true) {
			for (let i = 0; i < sides; i++) {
				const a0 = (i / sides) * Math.PI * 2;
				const a1 = ((i + 1) / sides) * Math.PI * 2;
				const am = (a0 + a1) / 2;
				const p0 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
				const p1 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
				const p2 = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
				const p3 = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
				this.quad(p0, p1, p2, p3, color, mat, normalize([Math.cos(am), (r0 - r1) / Math.max(y1 - y0, 0.001), Math.sin(am)]));
				if (caps) {
					this.tri([cx, y1, cz], p3, p2, color, mat, [0, 1, 0]);
					this.tri([cx, y0, cz], p0, p1, color, mat, [0, -1, 0]);
				}
			}
		}
		// Ekseni z olan silindir (tekerlek).
		wheel(cx, cy, cz, radius, half, sides, color, mat = MAT.plain) {
			for (let i = 0; i < sides; i++) {
				const a0 = (i / sides) * Math.PI * 2;
				const a1 = ((i + 1) / sides) * Math.PI * 2;
				const am = (a0 + a1) / 2;
				const x0 = cx + Math.cos(a0) * radius;
				const y0 = cy + Math.sin(a0) * radius;
				const x1 = cx + Math.cos(a1) * radius;
				const y1 = cy + Math.sin(a1) * radius;
				this.quad([x0, y0, cz - half], [x1, y1, cz - half], [x1, y1, cz + half], [x0, y0, cz + half], color, mat, [Math.cos(am), Math.sin(am), 0]);
				this.tri([cx, cy, cz + half], [x0, y0, cz + half], [x1, y1, cz + half], color, mat, [0, 0, 1]);
				this.tri([cx, cy, cz - half], [x1, y1, cz - half], [x0, y0, cz - half], color, mat, [0, 0, -1]);
			}
		}
		// Yandan profil (x, y; saat yönünün tersine, dışbükey) z boyunca uzatılır.
		extrude(profile, z0, z1, color, mat = MAT.plain) {
			for (let i = 0; i < profile.length; i++) {
				const [ax, ay] = profile[i];
				const [bx, by] = profile[(i + 1) % profile.length];
				this.quad([ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1], color, mat, normalize([by - ay, -(bx - ax), 0]));
			}
			for (let i = 1; i + 1 < profile.length; i++) {
				const [a, b, c] = [profile[0], profile[i], profile[i + 1]];
				this.tri([a[0], a[1], z1], [b[0], b[1], z1], [c[0], c[1], z1], color, mat, [0, 0, 1]);
				this.tri([a[0], a[1], z0], [c[0], c[1], z0], [b[0], b[1], z0], color, mat, [0, 0, -1]);
			}
		}
		disc(cx, cy, cz, radius, sides, color, mat, inner = 0) {
			for (let i = 0; i < sides; i++) {
				const a0 = (i / sides) * Math.PI * 2;
				const a1 = ((i + 1) / sides) * Math.PI * 2;
				const o0 = [cx + Math.cos(a0) * radius, cy, cz + Math.sin(a0) * radius];
				const o1 = [cx + Math.cos(a1) * radius, cy, cz + Math.sin(a1) * radius];
				if (inner > 0) {
					const i0 = [cx + Math.cos(a0) * inner, cy, cz + Math.sin(a0) * inner];
					const i1 = [cx + Math.cos(a1) * inner, cy, cz + Math.sin(a1) * inner];
					this.quad(i0, o0, o1, i1, color, mat, [0, 1, 0]);
				} else {
					this.tri([cx, cy, cz], o0, o1, color, mat, [0, 1, 0]);
				}
			}
		}
		build(gl) {
			const buffer = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.data), gl.STATIC_DRAW);
			return { buffer, count: this.data.length / STRIDE };
		}
	}

	// ---------------------------------------------------------------- Şehir
	const PAINT = {
		ground: [0.06, 0.055, 0.06], road: [0.022, 0.021, 0.03], laneMark: [0.75, 0.55, 0.14], sidewalk: [0.3, 0.22, 0.2], grass: [0.04, 0.17, 0.05],
		towerBlue: [0.09, 0.18, 0.36], towerSand: [0.55, 0.36, 0.2], towerWhite: [0.6, 0.55, 0.58], towerPink: [0.55, 0.11, 0.27],
		glass: [0.012, 0.07, 0.11], roof: [0.1, 0.07, 0.11], palmTrunk: [0.17, 0.085, 0.035], palmLeaf: [0.02, 0.2, 0.045],
		containerRed: [0.42, 0.04, 0.025], containerTeal: [0.012, 0.23, 0.24], barrier: [0.34, 0.31, 0.34],
		stationWall: [0.46, 0.47, 0.55], stationBlue: [0.015, 0.07, 0.36], beaconBlue: [0.08, 0.35, 1.0], garageWall: [0.11, 0.17, 0.14],
		beaconGreen: [0.05, 0.9, 0.35], signalPost: [0.035, 0.035, 0.045],
	};
	const NEON = [[1.0, 0.08, 0.45], [0.04, 0.75, 0.95], [1.0, 0.33, 0.04], [0.42, 0.1, 1.0]];
	const SUN_DIR = normalize([0.42, 0.66, 0.62]);

	const hash = (a, b) => {
		const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
		return v - Math.floor(v);
	};

	function convexHull(points) {
		const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
		const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
		const half = (list) => {
			const out = [];
			for (const p of list) {
				while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
				out.push(p);
			}
			out.pop();
			return out;
		};
		return half(sorted).concat(half(sorted.reverse()));
	}

	function addShadow(builder, corners, height) {
		const dx = (-SUN_DIR[0] / SUN_DIR[1]) * height;
		const dz = (-SUN_DIR[2] / SUN_DIR[1]) * height;
		const hull = convexHull(corners.concat(corners.map(([x, z]) => [x + dx, z + dz])));
		for (let i = 1; i + 1 < hull.length; i++) {
			builder.tri([hull[0][0], 0.04, hull[0][1]], [hull[i][0], 0.04, hull[i][1]], [hull[i + 1][0], 0.04, hull[i + 1][1]], [0, 0, 0], MAT.shadow, [0, 1, 0]);
		}
	}

	function addPalmLeaf(builder, x, y, z, yaw) {
		const c = Math.cos(yaw);
		const s = Math.sin(yaw);
		for (const direction of [-1, 1]) {
			let previous = null;
			for (let step = 0; step <= 5; step++) {
				const t = step / 5;
				const along = direction * t * 2.3;
				const lift = 0.75 * t - 1.5 * t * t;
				const width = 0.42 * Math.sin(Math.PI * Math.min(t * 0.92 + 0.08, 1)) + 0.015;
				const point = (side, drop) => [x + along * c - side * s, y + lift - drop, z + along * s + side * c];
				const row = [point(-width, 0.14), point(0, 0), point(width, 0.14)];
				if (previous) {
					const shade = step % 2 ? PAINT.palmLeaf : [PAINT.palmLeaf[0] * 1.4, PAINT.palmLeaf[1] * 1.25, PAINT.palmLeaf[2]];
					builder.quad(previous[0], row[0], row[1], previous[1], shade, MAT.foliage);
					builder.quad(previous[1], row[1], row[2], previous[2], shade, MAT.foliage);
				}
				previous = row;
			}
		}
	}

	// ---------------------------------------------------------------- Trafik ışıkları
	const LAMP_HEIGHT = { red: 5.07, yellow: 4.75, green: 4.43 };
	const LAMP_DIM = { red: [0.12, 0.01, 0.01], yellow: [0.13, 0.085, 0.004], green: [0.004, 0.1, 0.035] };
	const LAMP_LIT = { red: [1.0, 0.03, 0.015, 1], yellow: [1.0, 0.55, 0.0, 1], green: [0.03, 1.0, 0.32, 1] };
	// Kare lambayı direk başının verilen yüzüne koyar. axis 'x': x boyunca gelen araçlara bakar.
	function lampFace(builder, x, z, axis, side, y, offset, color, mat) {
		if (axis === 'x') builder.box(x + side * offset, y, z, 0.012, 0.24, 0.24, color, mat);
		else builder.box(x, y, z + side * offset, 0.24, 0.24, 0.012, color, mat);
	}
	function addSignalPost(solid, shadows, x, z, color) {
		solid.prism(x, z, 0, 4.2, 0.1, 0.07, 6, color, MAT.plain, false);
		solid.box(x, 4.75, z, 0.4, 1.08, 0.4, color, MAT.plain);
		for (const state of ['red', 'yellow', 'green']) {
			for (const axis of ['x', 'y']) for (const side of [-1, 1]) lampFace(solid, x, z, axis, side, LAMP_HEIGHT[state], 0.203, LAMP_DIM[state], MAT.plain);
		}
		addShadow(shadows, [[x - 0.12, z - 0.12], [x + 0.12, z - 0.12], [x + 0.12, z + 0.12], [x - 0.12, z + 0.12]], 5.2);
	}
	// Aynı eşlikteki kavşaklar aynı anda aynı rengi yakar: eşlik x yön x renk başına tek ağ yeter.
	function signalMeshes(gl, Roads) {
		const posts = Roads.signalPosts();
		return [0, 1].map((parity) => {
			const group = {};
			for (const axis of ['x', 'y']) {
				group[axis] = {};
				for (const state of ['red', 'yellow', 'green']) {
					const b = new MeshBuilder();
					for (const p of posts) {
						if ((p.i + p.j) % 2 !== parity) continue;
						for (const side of [-1, 1]) lampFace(b, p.x * CM, p.y * CM, axis, side, LAMP_HEIGHT[state], 0.212, [1, 1, 1], MAT.emissive);
					}
					group[axis][state] = b.build(gl);
				}
			}
			return group;
		});
	}

	function buildCity(pieces, City) {
		const flat = new MeshBuilder();
		const shadows = new MeshBuilder();
		const solid = new MeshBuilder();
		flat.box(0, -0.6, 0, 3200, 0.01, 3200, [0.012, 0.045, 0.075], MAT.water, 0, true);

		for (const p of pieces) {
			const x = p.x * CM;
			const y = p.z * CM;
			const z = p.y * CM;
			const sx = p.sx * CM;
			const sy = p.sz * CM;
			const sz = p.sy * CM;
			const yaw = toRad(p.yaw);
			const color = PAINT[p.paint];
			const corners = [[x - sx / 2, z - sz / 2], [x + sx / 2, z - sz / 2], [x + sx / 2, z + sz / 2], [x - sx / 2, z + sz / 2]];
			if (p.paint === 'ground' || p.paint === 'road' || p.paint === 'laneMark' || p.paint === 'sidewalk' || p.paint === 'grass') {
				const mat = p.paint === 'road' || p.paint === 'ground' ? MAT.asphalt : p.paint === 'sidewalk' ? MAT.tiles : p.paint === 'grass' ? MAT.foliage : MAT.plain;
				flat.box(x, y, z, sx, sy, sz, color, mat, yaw, true);
			} else if (p.paint === 'palmTrunk') {
				for (let part = 0; part < 6; part++) {
					const r0 = 0.27 - part * 0.018;
					const shade = part % 2 ? color : [color[0] * 1.35, color[1] * 1.35, color[2] * 1.2];
					solid.prism(x, z, part, part + 1, r0, r0 - 0.03, 6, shade, MAT.plain, false);
				}
				addShadow(shadows, corners, 6);
				const dx = (-SUN_DIR[0] / SUN_DIR[1]) * 6;
				const dz = (-SUN_DIR[2] / SUN_DIR[1]) * 6;
				shadows.disc(x + dx, 0.04, z + dz, 1.7, 9, [0, 0, 0], MAT.shadow);
			} else if (p.paint === 'palmLeaf') {
				addPalmLeaf(solid, x, y, z, yaw);
			} else if (p.paint.startsWith('tower')) {
				solid.box(x, y, z, sx, sy, sz, color, MAT.facade);
				addShadow(shadows, corners, sy);
				const pick = hash(p.x, p.y);
				const neon = NEON[Math.floor(hash(p.y, p.x) * NEON.length) % NEON.length];
				if (pick < 0.45) solid.box(x, 3.95, z, sx + 0.24, 0.2, sz + 0.24, neon, MAT.emissive);
				if (pick > 0.7) {
					for (const side of [-1, 1]) {
						solid.box(x + side * (sx / 2 + 0.05), (sy + 4) / 2, z + side * (sz / 2 + 0.05), 0.18, sy - 5, 0.18, neon, MAT.emissive);
					}
				}
				if (sy > 70) solid.box(x, sy + 1.8, z, 0.5, 0.5, 0.5, [1, 0.05, 0.03], MAT.emissive);
			} else if (p.paint === 'glass') {
				solid.box(x, y, z, sx, sy, sz, color, MAT.glass);
			} else if (p.paint.startsWith('beacon')) {
				solid.box(x, y, z, sx, sy, sz, color, MAT.emissive);
			} else if (p.paint === 'signalPost') {
				addSignalPost(solid, shadows, x, z, color);
			} else if (p.paint === 'stationWall' || p.paint === 'garageWall') {
				solid.box(x, y, z, sx, sy, sz, color, MAT.plain);
				addShadow(shadows, corners, y + sy / 2);
			} else if (p.paint.startsWith('container')) {
				solid.box(x, y, z, sx, sy, sz, color, MAT.ridged);
				addShadow(shadows, corners, y + sy / 2);
			} else {
				solid.box(x, y, z, sx, sy, sz, color, MAT.plain);
				if (p.paint === 'barrier') solid.box(x, y + sy / 2 + 0.04, z, sx * 1.02, 0.08, sz * 1.0, [0.55, 0.12, 0.3], MAT.plain);
			}
		}

		// Yaya geçitleri ve meydan desenleri (yalnızca görsel).
		const half = City.halfExtent * CM;
		const roadHalf = City.roadWidth * CM * 0.5;
		for (let i = 0; i <= City.blocks; i++) {
			for (let j = 0; j <= City.blocks; j++) {
				const cx = City.roadCenter(i) * CM;
				const cz = City.roadCenter(j) * CM;
				for (const side of [-1, 1]) {
					const offset = side * (roadHalf + 1.9);
					for (let stripe = -5; stripe <= 5; stripe++) {
						if (Math.abs(cx + offset) < half - 1) flat.box(cx + offset, 0.035, cz + stripe * 1.15, 2.4, 0.01, 0.55, [0.5, 0.46, 0.46], MAT.plain, 0, true);
						if (Math.abs(cz + offset) < half - 1) flat.box(cx + stripe * 1.15, 0.035, cz + offset, 0.55, 0.01, 2.4, [0.5, 0.46, 0.46], MAT.plain, 0, true);
					}
				}
			}
		}
		const plaza = City.blockBounds(2, 2);
		const plazaCenter = [((plaza.minX + plaza.maxX) / 2) * CM, ((plaza.minY + plaza.maxY) / 2) * CM];
		const inner = (City.blockSize - City.sidewalkWidth * 2) * CM;
		flat.box(plazaCenter[0], 0.03, plazaCenter[1], inner, 0.01, inner, [0.26, 0.13, 0.2], MAT.plaza, 0, true);
		return { flat, shadows, solid, plazaCenter };
	}

	// ---------------------------------------------------------------- Karakter ve araç
	const SKIN = [0.5, 0.26, 0.16];
	const HAIR = [0.022, 0.012, 0.01];
	const SHIRT = [0.0, 0.32, 0.34];
	const PANTS = [0.025, 0.04, 0.11];
	const SHOE = [0.7, 0.68, 0.66];
	const CAR_PAINT = [0.78, 0.035, 0.17];
	const DARK = [0.012, 0.012, 0.016];

	function heroMeshes(gl) {
		const body = new MeshBuilder();
		body.box(0, 0.93, 0, 0.23, 0.17, 0.36, PANTS);
		body.box(0.005, 1.03, 0, 0.245, 0.04, 0.37, DARK);
		body.box(0, 1.18, 0, 0.23, 0.28, 0.38, SHIRT);
		body.box(0, 1.41, 0, 0.27, 0.22, 0.46, SHIRT);
		body.box(0.137, 1.41, 0, 0.006, 0.22, 0.09, [0.75, 0.6, 0.45]);
		body.box(0.117, 1.18, 0, 0.006, 0.28, 0.09, [0.75, 0.6, 0.45]);
		body.box(-0.137, 1.4, 0, 0.006, 0.09, 0.4, [0.9, 0.14, 0.4]);
		body.box(0, 1.55, 0, 0.1, 0.09, 0.11, SKIN);
		body.prism(0, 0, 1.58, 1.82, 0.12, 0.125, 8, SKIN);
		body.prism(-0.008, 0, 1.775, 1.88, 0.14, 0.1, 8, HAIR);
		body.box(-0.1, 1.72, 0, 0.07, 0.16, 0.23, HAIR);
		for (const side of [-1, 1]) body.box(0.119, 1.715, side * 0.045, 0.012, 0.022, 0.034, DARK);

		const leg = new MeshBuilder();
		leg.box(0, -0.22, 0, 0.17, 0.46, 0.16, PANTS);
		leg.box(0, -0.63, 0, 0.13, 0.42, 0.13, PANTS);
		leg.box(0.05, -0.875, 0, 0.28, 0.09, 0.15, SHOE);
		const arm = new MeshBuilder();
		arm.box(0, -0.12, 0, 0.13, 0.28, 0.125, SHIRT);
		arm.box(0, -0.4, 0, 0.085, 0.3, 0.085, SKIN);
		arm.box(0.005, -0.59, 0, 0.08, 0.1, 0.06, SKIN);
		return { body: body.build(gl), leg: leg.build(gl), arm: arm.build(gl) };
	}

	function carMeshes(gl) {
		const body = new MeshBuilder();
		body.extrude([[-2.3, 0.35], [2.3, 0.35], [2.3, 0.62], [2.14, 0.78], [0.9, 0.93], [-1.5, 0.96], [-2.2, 0.91], [-2.3, 0.72]], -0.97, 0.97, CAR_PAINT, MAT.paint);
		body.quad([0.95, 0.928, -0.2], [0.95, 0.928, 0.2], [2.13, 0.787, 0.2], [2.13, 0.787, -0.2], [0.85, 0.82, 0.8], MAT.paint, [0.12, 0.99, 0]);
		body.quad([-2.19, 0.918, -0.2], [-2.19, 0.918, 0.2], [-1.55, 0.966, 0.2], [-1.55, 0.966, -0.2], [0.85, 0.82, 0.8], MAT.paint, [-0.07, 1, 0]);
		for (const side of [-1, 1]) {
			body.box(0, 0.4, side * 0.975, 2.2, 0.12, 0.05, DARK);
			body.box(0.72, 1.01, side * 1.05, 0.13, 0.09, 0.17, CAR_PAINT, MAT.paint);
			body.box(2.3, 0.64, side * 0.64, 0.04, 0.085, 0.4, [1.0, 0.92, 0.65], MAT.emissive);
			body.box(-2.05, 1.0, side * 0.7, 0.09, 0.1, 0.06, DARK);
			for (const axle of [-1.45, 1.45]) body.wheel(axle, 0.43, side * 0.945, 0.42, 0.032, 14, DARK);
		}
		body.box(2.3, 0.47, 0, 0.05, 0.13, 1.05, DARK);
		body.box(2.22, 0.36, 0, 0.22, 0.09, 1.9, DARK);
		body.box(-2.22, 0.38, 0, 0.22, 0.11, 1.9, DARK);
		body.box(-2.1, 1.07, 0, 0.3, 0.05, 1.72, CAR_PAINT, MAT.paint);
		body.box(-2.31, 0.52, 0, 0.03, 0.13, 0.5, [0.8, 0.78, 0.7]);

		const cabin = new MeshBuilder();
		cabin.extrude([[-1.55, 0.94], [0.97, 0.91], [0.34, 1.37], [-0.86, 1.4]], -0.84, 0.84, [0.025, 0.045, 0.075], MAT.glass);
		cabin.extrude([[-0.98, 1.37], [0.4, 1.34], [0.26, 1.44], [-0.86, 1.46]], -0.855, 0.855, CAR_PAINT, MAT.paint);
		for (const side of [-1, 1]) cabin.box(-0.34, 1.17, side * 0.85, 0.09, 0.46, 0.02, DARK);

		const tail = new MeshBuilder();
		for (const side of [-1, 1]) tail.box(-2.315, 0.75, side * 0.62, 0.03, 0.09, 0.5, [0.75, 0.01, 0.01], MAT.emissive);

		const wheel = new MeshBuilder();
		wheel.wheel(0, 0, 0, 0.36, 0.13, 16, DARK);
		wheel.wheel(0, 0, 0, 0.23, 0.136, 12, [0.42, 0.43, 0.48], MAT.paint);
		wheel.box(0, 0, 0, 0.4, 0.055, 0.285, [0.06, 0.06, 0.08]);
		wheel.box(0, 0, 0, 0.055, 0.4, 0.285, [0.06, 0.06, 0.08]);
		wheel.wheel(0, 0, 0, 0.06, 0.15, 8, [0.7, 0.5, 0.1], MAT.paint);
		return { body: body.build(gl), cabin: cabin.build(gl), tail: tail.build(gl), wheel: wheel.build(gl) };
	}

	// ---------------------------------------------------------------- Trafik ve polis araçları
	const TRAFFIC_COLORS = [
		[0.72, 0.72, 0.74, 1], [0.03, 0.03, 0.036, 1], [0.27, 0.3, 0.35, 1], [0.015, 0.08, 0.42, 1],
		[0.62, 0.08, 0.015, 1], [0.0, 0.25, 0.23, 1], [0.82, 0.48, 0.02, 1], [0.17, 0.035, 0.33, 1],
	];
	const GLASS = [0.025, 0.045, 0.075];
	// Gövde profilleri (x: ön +, y: yukarı). paint: boyalı parçalar, glass: camlar.
	const MODELS = [
		{ // sedan
			body: [[-2.3, 0.36], [2.3, 0.36], [2.3, 0.72], [2.05, 0.86], [1.05, 0.93], [-1.55, 0.95], [-2.25, 0.9], [-2.3, 0.75]], width: 0.95,
			glass: [[-1.4, 0.93], [1.05, 0.91], [0.45, 1.45], [-0.8, 1.47]], glassWidth: 0.84,
			roof: [[-0.92, 1.43], [0.5, 1.41], [0.4, 1.5], [-0.8, 1.52]], pillars: [-0.2],
		},
		{ // yüksek arkalı küçük araç
			body: [[-2.2, 0.36], [2.25, 0.36], [2.25, 0.75], [1.95, 0.9], [1.15, 0.98], [-2.2, 1.02]], width: 0.93,
			glass: [[-2.14, 1.0], [1.15, 0.96], [0.5, 1.54], [-1.95, 1.58]], glassWidth: 0.82,
			roof: [[-2.02, 1.53], [0.56, 1.5], [0.44, 1.61], [-1.96, 1.65]], pillars: [-1.35, -0.3],
		},
		{ // kapalı kasa minibüs
			body: [[-2.3, 0.4], [2.3, 0.4], [2.3, 0.85], [2.12, 1.07], [-2.3, 1.1]], width: 0.97,
			cargo: [[-2.3, 1.08], [0.66, 1.08], [0.66, 2.04], [-2.3, 2.04]],
			glass: [[0.66, 1.07], [2.08, 1.05], [1.55, 1.7], [0.66, 1.72]], glassWidth: 0.9,
			roof: [[0.66, 1.68], [1.58, 1.66], [1.48, 1.77], [0.66, 1.79]], pillars: [],
		},
	];

	function addUnderside(builder) {
		for (const side of [-1, 1]) {
			builder.box(0, 0.4, side * 0.955, 2.2, 0.12, 0.05, DARK);
			builder.box(2.3, 0.66, side * 0.62, 0.04, 0.09, 0.4, [1.0, 0.92, 0.65], MAT.emissive);
			for (const axle of [-1.45, 1.45]) {
				builder.wheel(axle, 0.43, side * 0.93, 0.42, 0.03, 10, DARK);
				builder.wheel(axle, 0.36, side * 0.9, 0.36, 0.11, 10, DARK);
				builder.wheel(axle, 0.36, side * 0.915, 0.21, 0.105, 8, [0.42, 0.43, 0.48], MAT.paint);
			}
		}
		builder.box(2.3, 0.48, 0, 0.05, 0.13, 1.0, DARK);
		builder.box(2.22, 0.37, 0, 0.22, 0.09, 1.85, DARK);
		builder.box(-2.22, 0.39, 0, 0.22, 0.11, 1.85, DARK);
	}

	function tailLamps(gl) {
		const tail = new MeshBuilder();
		for (const side of [-1, 1]) tail.box(-2.315, 0.76, side * 0.66, 0.03, 0.12, 0.34, [0.75, 0.01, 0.01], MAT.emissive);
		return tail.build(gl);
	}

	function trafficMeshes(gl) {
		const models = MODELS.map((model) => {
			// Boyalı parçalar beyaz üretilir; renk çizimde verilir.
			const paint = new MeshBuilder();
			const white = [1, 1, 1];
			paint.extrude(model.body, -model.width, model.width, white, MAT.paint);
			if (model.cargo) paint.extrude(model.cargo, -0.96, 0.96, white, MAT.paint);
			paint.extrude(model.roof, -model.glassWidth - 0.015, model.glassWidth + 0.015, white, MAT.paint);
			for (const x of model.pillars) for (const side of [-1, 1]) paint.box(x, 1.22, side * model.glassWidth, 0.1, 0.52, 0.025, white, MAT.paint);
			const detail = new MeshBuilder();
			detail.extrude(model.glass, -model.glassWidth, model.glassWidth, GLASS, MAT.glass);
			addUnderside(detail);
			return { paint: paint.build(gl), detail: detail.build(gl) };
		});
		return { models, tail: tailLamps(gl) };
	}

	function policeMeshes(gl) {
		const sedan = MODELS[0];
		const black = [0.012, 0.014, 0.022];
		const white = [0.74, 0.75, 0.78];
		const body = new MeshBuilder();
		body.extrude(sedan.body, -sedan.width, sedan.width, black, MAT.paint);
		body.extrude(sedan.roof, -sedan.glassWidth - 0.015, sedan.glassWidth + 0.015, white, MAT.paint);
		for (const side of [-1, 1]) {
			body.box(-0.2, 0.7, side * 0.956, 1.9, 0.42, 0.012, white, MAT.paint);
			body.box(-0.1, 0.56, side * 0.962, 3.9, 0.06, 0.008, [0.03, 0.18, 0.85]);
			body.box(-0.2, 1.22, side * sedan.glassWidth, 0.1, 0.5, 0.025, black, MAT.paint);
		}
		body.extrude(sedan.glass, -sedan.glassWidth, sedan.glassWidth, GLASS, MAT.glass);
		addUnderside(body);
		body.box(2.37, 0.55, 0, 0.06, 0.34, 1.15, DARK);
		body.box(-0.2, 1.545, 0, 0.36, 0.06, 1.3, DARK);
		const red = new MeshBuilder();
		red.box(-0.2, 1.63, -0.37, 0.3, 0.12, 0.5, [1.0, 0.03, 0.015], MAT.emissive);
		const blue = new MeshBuilder();
		blue.box(-0.2, 1.63, 0.37, 0.3, 0.12, 0.5, [0.03, 0.2, 1.0], MAT.emissive);
		return { body: body.build(gl), red: red.build(gl), blue: blue.build(gl), tail: tailLamps(gl) };
	}

	// ---------------------------------------------------------------- Yayalar
	const PED_STYLES = [
		{ shirt: [0.72, 0.71, 0.68], pants: [0.04, 0.09, 0.26], skin: [0.5, 0.26, 0.16], hair: [0.02, 0.012, 0.01], shoe: [0.07, 0.06, 0.06] },
		{ shirt: [0.75, 0.2, 0.02], pants: [0.03, 0.03, 0.04], skin: [0.19, 0.085, 0.045], hair: [0.008, 0.006, 0.006], shoe: [0.5, 0.5, 0.5] },
		{ shirt: [0.2, 0.05, 0.4], pants: [0.42, 0.3, 0.17], skin: [0.7, 0.42, 0.29], hair: [0.12, 0.05, 0.018], shoe: [0.2, 0.1, 0.05], long: true },
		{ shirt: [0.025, 0.28, 0.09], pants: [0.13, 0.13, 0.15], skin: [0.4, 0.19, 0.1], hair: [0.36, 0.35, 0.34], shoe: [0.05, 0.05, 0.05] },
		{ shirt: [0.85, 0.2, 0.42], pants: [0.66, 0.64, 0.6], skin: [0.74, 0.47, 0.33], hair: [0.68, 0.45, 0.11], shoe: [0.55, 0.1, 0.2], long: true },
		{ shirt: [0.02, 0.05, 0.2], pants: [0.27, 0.21, 0.085], skin: [0.27, 0.125, 0.065], hair: [0.015, 0.01, 0.01], shoe: [0.3, 0.15, 0.06] },
	];

	function pedMeshes(gl) {
		return PED_STYLES.map((style) => {
			const torso = (b) => {
				b.box(0, 0.93, 0, 0.22, 0.17, 0.34, style.pants);
				b.box(0, 1.23, 0, 0.23, 0.44, 0.4, style.shirt);
				b.box(0, 1.49, 0, 0.09, 0.09, 0.1, style.skin);
				b.prism(0, 0, 1.53, 1.78, 0.115, 0.12, 6, style.skin);
				b.prism(-0.01, 0, 1.72, 1.84, 0.135, 0.095, 6, style.hair);
				if (style.long) b.box(-0.1, 1.6, 0, 0.07, 0.3, 0.25, style.hair);
			};
			const legShape = (b, x, y, z) => {
				b.box(x, y - 0.24, z, 0.16, 0.5, 0.15, style.pants);
				b.box(x, y - 0.66, z, 0.13, 0.4, 0.13, style.pants);
				b.box(x + 0.05, y - 0.885, z, 0.26, 0.08, 0.14, style.shoe);
			};
			const armShape = (b, x, y, z) => {
				b.box(x, y - 0.14, z, 0.12, 0.3, 0.11, style.shirt);
				b.box(x, y - 0.45, z, 0.08, 0.34, 0.08, style.skin);
			};
			const body = new MeshBuilder();
			torso(body);
			const leg = new MeshBuilder();
			legShape(leg, 0, 0, 0);
			const arm = new MeshBuilder();
			armShape(arm, 0, 0, 0);
			// Uzaktaki ve yerdeki yayalar tek parça çizilir.
			const still = new MeshBuilder();
			torso(still);
			for (const side of [-1, 1]) {
				legShape(still, 0, 0.925, side * 0.1);
				armShape(still, 0, 1.43, side * 0.265);
			}
			return { body: body.build(gl), leg: leg.build(gl), arm: arm.build(gl), still: still.build(gl) };
		});
	}

	function effectMeshes(gl) {
		const blob = new MeshBuilder();
		blob.disc(0, 0.045, 0, 1, 18, [0, 0, 0], MAT.shadow);
		const beam = new MeshBuilder();
		beam.prism(0, 0, 0, 1, 1, 1, 14, [1, 1, 1], MAT.emissive, false);
		const ring = new MeshBuilder();
		ring.disc(0, 0.07, 0, 1, 40, [1, 1, 1], MAT.emissive, 0.86);
		const fill = new MeshBuilder();
		fill.disc(0, 0.06, 0, 0.86, 40, [1, 1, 1], MAT.emissive);
		const arrow = new MeshBuilder();
		const base = [[-0.34, 0.65, -0.34], [0.34, 0.65, -0.34], [0.34, 0.65, 0.34], [-0.34, 0.65, 0.34]];
		for (let i = 0; i < 4; i++) arrow.tri([0, 0, 0], base[i], base[(i + 1) % 4], [1, 1, 1], MAT.emissive);
		arrow.quad(base[0], base[1], base[2], base[3], [0.6, 0.6, 0.6], MAT.emissive, [0, 1, 0]);
		return { blob: blob.build(gl), beam: beam.build(gl), ring: ring.build(gl), fill: fill.build(gl), arrow: arrow.build(gl) };
	}

	// ---------------------------------------------------------------- Gölgelendiriciler
	const PRECISION = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';

	const SKY_CHUNK = `
const vec3 SKY_SUN = vec3(0.5535, 0.1630, 0.8168);
vec3 skyColor(vec3 d) {
	vec3 c = mix(vec3(0.93, 0.30, 0.15), vec3(0.52, 0.09, 0.28), smoothstep(0.0, 0.2, d.y));
	c = mix(c, vec3(0.030, 0.018, 0.13), smoothstep(0.15, 0.7, d.y));
	float s = max(dot(d, SKY_SUN), 0.0);
	c += vec3(0.9, 0.38, 0.08) * pow(s, 16.0) * 0.6;
	c += vec3(2.4, 1.5, 0.6) * smoothstep(0.9982, 0.9988, s);
	return c;
}
vec3 present(vec3 c) {
	c = c / (1.0 + c * 0.16);
	return pow(max(c, vec3(0.0)), vec3(0.4545));
}
float hash12(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
`;

	const SKY_VERTEX = `
attribute vec2 aPos;
varying vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

	const SKY_FRAGMENT = PRECISION + SKY_CHUNK + `
uniform mat4 uInverse;
uniform vec3 uCam;
varying vec2 vNdc;
float noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
	vec4 far = uInverse * vec4(vNdc, 1.0, 1.0);
	vec3 d = normalize(far.xyz / far.w - uCam);
	vec3 c = skyColor(d);
	if (d.y > 0.0) {
		vec2 p = d.xz / (d.y + 0.12);
		float n = noise(p * vec2(0.9, 2.6)) * 0.65 + noise(p * vec2(2.4, 7.0)) * 0.35;
		float cloud = smoothstep(0.56, 0.82, n) * smoothstep(0.02, 0.1, d.y) * (1.0 - smoothstep(0.22, 0.5, d.y));
		c = mix(c, vec3(0.85, 0.22, 0.30) + vec3(0.5, 0.25, 0.05) * pow(max(dot(d, SKY_SUN), 0.0), 6.0), cloud * 0.7);
	} else {
		c = vec3(0.70, 0.24, 0.22);
	}
	gl_FragColor = vec4(present(c), 1.0);
}
`;

	const WORLD_VERTEX = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
attribute float aMat;
uniform mat4 uViewProj;
uniform mat4 uModel;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vColor;
varying float vMat;
void main() {
	vec4 world = uModel * vec4(aPos, 1.0);
	vPos = world.xyz;
	vNormal = (uModel * vec4(aNormal, 0.0)).xyz;
	vColor = aColor;
	vMat = aMat;
	gl_Position = uViewProj * world;
}
`;

	const WORLD_FRAGMENT = PRECISION + SKY_CHUNK + `
uniform vec3 uCam;
uniform vec3 uSun;
uniform vec4 uTint;
uniform float uTime;
uniform vec2 uPlaza;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vColor;
varying float vMat;
float fade(float d, float a, float b) { return clamp((d - a) / (b - a), 0.0, 1.0); }
void main() {
	vec3 toCam = uCam - vPos;
	float dist = length(toCam);
	vec3 V = toCam / max(dist, 0.001);
	float fogAmount = 1.0 - exp(-pow(dist * 0.0021, 2.0));
	vec2 flatDir = normalize(-V.xz + vec2(0.0001));
	float towardSun = pow(max(dot(flatDir, normalize(SKY_SUN.xz)), 0.0), 4.0);
	vec3 fogColor = mix(vec3(0.58, 0.20, 0.27), vec3(0.95, 0.38, 0.16), towardSun);
	int mat = int(vMat + 0.5);
	if (mat == 10) {
		gl_FragColor = vec4(0.035, 0.012, 0.07, uTint.a * (1.0 - fogAmount));
		return;
	}
	vec3 base = vColor * uTint.rgb;
	if (mat == 4) {
		gl_FragColor = vec4(present(mix(base * 1.7, fogColor, fogAmount * 0.6)), uTint.a);
		return;
	}
	vec3 n = normalize(vNormal);
	vec3 glow = vec3(0.0);
	float gloss = 0.0;
	if (mat == 1 && abs(n.y) < 0.5) {
		float u = abs(n.x) > 0.5 ? vPos.z : vPos.x;
		float v = vPos.y;
		vec3 sky = skyColor(normalize(reflect(-V, n) + vec3(0.0, 0.15, 0.0)));
		if (v > 4.2) {
			vec2 grid = vec2(u / 2.4, (v - 4.2) / 3.2);
			vec2 f = fract(grid);
			float window = step(0.14, f.x) * step(f.x, 0.86) * step(0.24, f.y) * step(f.y, 0.8);
			float seed = hash12(floor(grid) + floor(n.xz * 3.0) * 17.0);
			float lit = step(0.76, seed);
			float far = fade(dist, 110.0, 260.0);
			vec3 pane = mix(vec3(0.012, 0.025, 0.05), sky * 0.55, 0.35);
			base = mix(base, pane, window * (1.0 - lit) * (1.0 - far));
			glow = mix(vec3(1.25, 0.72, 0.27), vec3(0.45, 0.75, 1.0), step(0.93, seed)) * window * lit * (1.0 - far) + vec3(0.07, 0.04, 0.02) * far;
		} else if (v > 0.5 && v < 3.3) {
			float cell = floor(u / 4.0);
			float inside = step(0.07, fract(u / 4.0)) * step(fract(u / 4.0), 0.93);
			float seed = hash12(vec2(cell, floor(n.x * 3.0 + n.z * 7.0)));
			vec3 shop = seed > 0.72 ? vec3(0.1, 0.8, 0.9) : (seed > 0.45 ? vec3(1.1, 0.6, 0.25) : vec3(0.02, 0.03, 0.06));
			base = mix(base * 0.45, vec3(0.02), inside);
			glow = shop * inside * (0.55 + 0.45 * smoothstep(0.5, 3.2, v));
		} else {
			base *= 0.6;
		}
	} else if (mat == 2) {
		base *= 0.85 + 0.3 * mix(hash12(floor(vPos.xz * 2.5)), 0.5, fade(dist, 12.0, 45.0));
	} else if (mat == 5) {
		vec2 f = fract(vPos.xz / 1.5);
		float line = max(step(f.x, 0.035), step(f.y, 0.035));
		base *= 1.0 - 0.3 * line * (1.0 - fade(dist, 18.0, 55.0));
	} else if (mat == 7) {
		base *= 0.8 + 0.4 * mix(hash12(floor(vPos.xz * 4.0)), 0.5, fade(dist, 10.0, 40.0));
	} else if (mat == 8) {
		vec2 p = vPos.xz - uPlaza;
		float r = length(p);
		float ring = step(0.5, fract(r / 3.4));
		base *= 1.0 + 0.55 * ring * (1.0 - fade(dist, 60.0, 160.0));
		float spoke = step(0.965, fract(atan(p.y, p.x) * 1.9099));
		base = mix(base, vec3(0.55, 0.36, 0.16), spoke * step(5.0, r));
		if (r < 5.0) base = r < 4.2 ? vec3(0.02, 0.22, 0.26) : vec3(0.7, 0.45, 0.15);
	} else if (mat == 9) {
		float u = abs(n.x) > 0.5 ? vPos.z : vPos.x;
		base *= mix(0.78 + 0.34 * step(0.5, fract(u / 0.42)), 0.95, fade(dist, 25.0, 70.0));
	} else if (mat == 6) {
		float t = uTime;
		n = normalize(vec3(0.05 * sin(vPos.x * 0.23 + t * 0.9) + 0.035 * sin(vPos.z * 0.61 - t * 1.5), 1.0,
			0.05 * sin(vPos.z * 0.19 + t * 0.7) + 0.035 * cos(vPos.x * 0.53 + t * 1.2)));
		vec3 r = reflect(-V, n);
		r.y = abs(r.y);
		float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
		vec3 water = mix(base, skyColor(r), clamp(fresnel, 0.0, 0.85));
		water += vec3(1.4, 0.7, 0.25) * pow(max(dot(r, SKY_SUN), 0.0), 90.0);
		gl_FragColor = vec4(present(mix(water, fogColor, fogAmount)), 1.0);
		return;
	} else if (mat == 3) {
		gloss = 1.0;
	} else if (mat == 11) {
		gloss = 0.5;
	}
	float ndl = dot(n, uSun);
	float diffuse = mat == 7 ? abs(ndl) * 0.75 + 0.2 : max(ndl, 0.0);
	vec3 ambient = mix(vec3(0.26, 0.16, 0.17), vec3(0.46, 0.38, 0.62), n.y * 0.5 + 0.5);
	vec3 color = base * (ambient + vec3(1.35, 0.93, 0.66) * diffuse) + glow;
	if (gloss > 0.0) {
		vec3 r = reflect(-V, n);
		float fresnel = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);
		vec3 sky = skyColor(vec3(r.x, abs(r.y), r.z));
		color = mix(color, sky, gloss * (0.12 + 0.55 * fresnel));
		color += vec3(1.6, 1.05, 0.6) * pow(max(dot(r, uSun), 0.0), 48.0) * gloss;
	}
	gl_FragColor = vec4(present(mix(color, fogColor, fogAmount)), uTint.a);
}
`;

	function compile(gl, vertex, fragment) {
		const program = gl.createProgram();
		for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
			const shader = gl.createShader(type);
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('Gölgelendirici derlenemedi: ' + gl.getShaderInfoLog(shader));
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Program bağlanamadı: ' + gl.getProgramInfoLog(program));
		return program;
	}

	class Renderer {
		constructor(canvas, pieces, City, Roads) {
			this.canvas = canvas;
			this.pieces = pieces;
			this.City = City;
			this.roads = Roads;
			const options = { alpha: false, antialias: true, depth: true, stencil: true, powerPreference: 'high-performance' };
			this.gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
			if (!this.gl) throw new Error('Bu cihazda WebGL açılamadı.');
			this.init();
		}

		// İlk kurulumda ve WebGL bağlamı geri geldiğinde çağrılır.
		init() {
			const gl = this.gl;
			this.sky = compile(gl, SKY_VERTEX, SKY_FRAGMENT);
			this.world = compile(gl, WORLD_VERTEX, WORLD_FRAGMENT);
			this.skyUniforms = { inverse: gl.getUniformLocation(this.sky, 'uInverse'), cam: gl.getUniformLocation(this.sky, 'uCam') };
			this.skyPosition = gl.getAttribLocation(this.sky, 'aPos');
			this.uniforms = {};
			for (const name of ['uViewProj', 'uModel', 'uCam', 'uSun', 'uTint', 'uTime', 'uPlaza']) this.uniforms[name] = gl.getUniformLocation(this.world, name);
			this.attributes = ['aPos', 'aNormal', 'aColor', 'aMat'].map((name) => gl.getAttribLocation(this.world, name));
			this.screen = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.screen);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
			const city = buildCity(this.pieces, this.City);
			this.city = { flat: city.flat.build(gl), shadows: city.shadows.build(gl), solid: city.solid.build(gl) };
			this.plaza = city.plazaCenter;
			this.hero = heroMeshes(gl);
			this.car = carMeshes(gl);
			this.effects = effectMeshes(gl);
			this.signals = signalMeshes(gl, this.roads);
			this.traffic = trafficMeshes(gl);
			this.police = policeMeshes(gl);
			this.walkers = pedMeshes(gl);
		}

		resize(cssWidth, cssHeight, scale) {
			const width = Math.max(1, Math.round(cssWidth * scale));
			const height = Math.max(1, Math.round(cssHeight * scale));
			if (this.canvas.width !== width || this.canvas.height !== height) {
				this.canvas.width = width;
				this.canvas.height = height;
			}
		}

		drawMesh(mesh, model, tint) {
			const gl = this.gl;
			if (!mesh.count) return;
			gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
			const bytes = STRIDE * 4;
			const sizes = [3, 3, 3, 1];
			let offset = 0;
			for (let i = 0; i < 4; i++) {
				gl.enableVertexAttribArray(this.attributes[i]);
				gl.vertexAttribPointer(this.attributes[i], sizes[i], gl.FLOAT, false, bytes, offset);
				offset += sizes[i] * 4;
			}
			gl.uniformMatrix4fv(this.uniforms.uModel, false, model || this.identity);
			gl.uniform4fv(this.uniforms.uTint, tint || [1, 1, 1, 1]);
			gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
		}

		heroPose(hero, time) {
			const speed = Math.hypot(hero.vx, hero.vy);
			const amplitude = Math.min(speed / 450, 1.25);
			const phase = (hero.stride / 250) * Math.PI * 2;
			let legs = [Math.sin(phase) * 0.75 * amplitude, -Math.sin(phase) * 0.75 * amplitude];
			let arms = [-Math.sin(phase) * 0.65 * amplitude, Math.sin(phase) * 0.65 * amplitude];
			if (amplitude < 0.05) arms = [Math.sin(time * 1.6) * 0.03, -Math.sin(time * 1.6) * 0.03];
			if (!hero.onGround) {
				legs = [0.55, -0.3];
				arms = [0.9, 0.7];
			}
			const bob = hero.onGround ? Math.abs(Math.sin(phase)) * 0.045 * amplitude : 0;
			return { legs, arms, bob, lean: 0.14 * Math.max(amplitude - 0.4, 0) };
		}

		drawHero(hero, time) {
			const pose = this.heroPose(hero, time);
			const root = Mat.chain(Mat.translate(hero.x * CM, hero.z * CM, hero.y * CM), Mat.rotateY(-toRad(hero.yaw)));
			const upper = Mat.chain(root, Mat.translate(0, pose.bob + 0.95, 0), Mat.rotateZ(-pose.lean), Mat.translate(0, -0.95, 0));
			this.drawMesh(this.hero.body, upper);
			[-1, 1].forEach((side, i) => {
				this.drawMesh(this.hero.leg, Mat.chain(root, Mat.translate(0, 0.925 + pose.bob, side * 0.105), Mat.rotateZ(pose.legs[i])));
				this.drawMesh(this.hero.arm, Mat.chain(upper, Mat.translate(0, 1.47, side * 0.295), Mat.rotateZ(pose.arms[i]), Mat.rotateX(-side * 0.07)));
			});
		}

		carRoot(car) {
			return Mat.chain(Mat.translate(car.x * CM, 0, car.y * CM), Mat.rotateY(-toRad(car.yaw)));
		}

		drawCar(car, braking, insideCar) {
			const root = this.carRoot(car);
			this.drawMesh(this.car.body, root);
			if (!insideCar) this.drawMesh(this.car.cabin, root);
			this.drawMesh(this.car.tail, root, braking ? [2.2, 2.2, 2.2, 1] : [0.55, 0.55, 0.55, 1]);
			for (const axle of [-1.45, 1.45]) {
				for (const side of [-1, 1]) {
					const steer = axle > 0 ? -toRad(car.steer) : 0;
					this.drawMesh(this.car.wheel, Mat.chain(root, Mat.translate(axle, 0.36, side * 0.93), Mat.rotateY(steer), Mat.rotateZ(-car.roll)));
				}
			}
		}

		// Kameranın önünde ve menzil içinde mi? (x,y oyun birimi)
		seen(view, x, y, range) {
			const dx = x - view.eye.x;
			const dy = y - view.eye.y;
			const distance = Math.hypot(dx, dy);
			if (distance > range) return false;
			if (distance < 900) return true;
			const flat = Math.hypot(view.forward.x, view.forward.y) || 1;
			return (dx * view.forward.x + dy * view.forward.y) / (distance * flat) > 0.42;
		}

		drawSignals(time) {
			const R = this.roads;
			[[1, 1], [1, 0]].forEach(([i, j]) => {
				const group = this.signals[(i + j) % 2];
				for (const axis of ['x', 'y']) {
					const state = R.lightState(i, j, axis, time);
					this.drawMesh(group[axis][state], null, LAMP_LIT[state]);
				}
			});
		}

		drawTrafficCar(car) {
			const root = this.carRoot(car);
			const model = this.traffic.models[car.model % this.traffic.models.length];
			this.drawMesh(model.paint, root, TRAFFIC_COLORS[car.color % TRAFFIC_COLORS.length]);
			this.drawMesh(model.detail, root);
			const bright = car.braking || car.mode !== 'drive' ? 2.2 : 0.55;
			this.drawMesh(this.traffic.tail, root, [bright, bright, bright, 1]);
		}

		drawPoliceCar(unit, time) {
			const root = this.carRoot(unit.car);
			this.drawMesh(this.police.body, root);
			this.drawMesh(this.police.tail, root, [0.8, 0.8, 0.8, 1]);
			const active = unit.mode !== 'leave';
			const phase = Math.floor(time * 5 + unit.id) % 2;
			const red = active ? (phase ? 1.5 : 0.2) : 0.3;
			const blue = active ? (phase ? 0.2 : 1.5) : 0.3;
			this.drawMesh(this.police.red, root, [red, red, red, 1]);
			this.drawMesh(this.police.blue, root, [blue, blue, blue, 1]);
		}

		drawPed(ped, time, detail) {
			const mesh = this.walkers[ped.variant % this.walkers.length];
			const size = 0.94 + (ped.id % 7) * 0.017;
			const root = Mat.chain(Mat.translate(ped.x * CM, 0, ped.y * CM), Mat.rotateY(-toRad(ped.yaw)), Mat.scale(size, size, size));
			if (ped.state === 'down') {
				this.drawMesh(mesh.still, Mat.chain(root, Mat.translate(0.9, 0.16, 0), Mat.rotateZ(Math.PI / 2)));
				return;
			}
			if (!detail) {
				this.drawMesh(mesh.still, root);
				return;
			}
			const speed = Math.hypot(ped.vx, ped.vy);
			const amplitude = Math.min(speed / 240, 1.2);
			const phase = (ped.stride / 190) * Math.PI * 2;
			const swing = amplitude < 0.05 ? Math.sin(time * 1.4 + ped.id) * 0.03 : Math.sin(phase) * 0.55 * amplitude;
			const upper = Mat.chain(root, Mat.translate(0, amplitude < 0.05 ? 0 : Math.abs(Math.sin(phase)) * 0.035, 0));
			this.drawMesh(mesh.body, upper);
			[-1, 1].forEach((side) => {
				this.drawMesh(mesh.leg, Mat.chain(root, Mat.translate(0, 0.925, side * 0.1), Mat.rotateZ(side * (amplitude < 0.05 ? 0 : swing))));
				this.drawMesh(mesh.arm, Mat.chain(upper, Mat.translate(0, 1.43, side * 0.265), Mat.rotateZ(-side * swing * 0.8), Mat.rotateX(-side * 0.07)));
			});
		}

		// scene: { view, time, signalTime, hero|null, car|null, braking, insideCar, markers, civils, police, peds }
		draw(scene) {
			const gl = this.gl;
			if (gl.isContextLost()) return;
			this.identity = this.identity || Mat.identity();
			const { view, time } = scene;
			const eye = [view.eye.x * CM, view.eye.z * CM, view.eye.y * CM];
			const target = [eye[0] + view.forward.x, eye[1] + view.forward.z, eye[2] + view.forward.y];
			const aspect = this.canvas.width / this.canvas.height;
			const fovy = Math.min(1.3, Math.max(0.55, 2 * Math.atan(Math.tan(toRad(view.fov) / 2) / aspect)));
			const viewProj = Mat.multiply(Mat.perspective(fovy, aspect, 0.2, 4000), Mat.lookAt(eye, target));

			gl.viewport(0, 0, this.canvas.width, this.canvas.height);
			gl.depthMask(true);
			gl.stencilMask(0xff);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
			gl.disable(gl.DEPTH_TEST);
			gl.disable(gl.BLEND);
			gl.disable(gl.STENCIL_TEST);
			gl.disable(gl.CULL_FACE);

			gl.useProgram(this.sky);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.screen);
			for (const location of this.attributes) gl.disableVertexAttribArray(location);
			gl.enableVertexAttribArray(this.skyPosition);
			gl.vertexAttribPointer(this.skyPosition, 2, gl.FLOAT, false, 0, 0);
			gl.uniformMatrix4fv(this.skyUniforms.inverse, false, Mat.invert(viewProj));
			gl.uniform3fv(this.skyUniforms.cam, eye);
			gl.drawArrays(gl.TRIANGLES, 0, 3);

			gl.useProgram(this.world);
			gl.uniformMatrix4fv(this.uniforms.uViewProj, false, viewProj);
			gl.uniform3fv(this.uniforms.uCam, eye);
			gl.uniform3fv(this.uniforms.uSun, SUN_DIR);
			gl.uniform1f(this.uniforms.uTime, time % 600);
			gl.uniform2fv(this.uniforms.uPlaza, this.plaza);

			// Zemin katmanı sırayla boyanır (derinlik sınaması yok, titreşim olmaz).
			gl.depthMask(false);
			this.drawMesh(this.city.flat);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			gl.enable(gl.STENCIL_TEST);
			gl.stencilFunc(gl.EQUAL, 0, 0xff);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
			this.drawMesh(this.city.shadows, null, [1, 1, 1, 0.42]);
			if (scene.hero) {
				const size = 0.42 - Math.min(scene.hero.z * CM, 1) * 0.15;
				this.drawMesh(this.effects.blob, Mat.chain(Mat.translate(scene.hero.x * CM, 0, scene.hero.y * CM), Mat.scale(size, 1, size)), [1, 1, 1, 0.5]);
			}
			if (scene.car) this.drawMesh(this.effects.blob, Mat.chain(this.carRoot(scene.car), Mat.scale(2.65, 1, 1.35)), [1, 1, 1, 0.55]);
			const civils = (scene.civils || []).filter((c) => this.seen(view, c.x, c.y, 17000));
			const police = (scene.police || []).filter((u) => this.seen(view, u.car.x, u.car.y, 20000));
			const peds = (scene.peds || []).filter((p) => this.seen(view, p.x, p.y, 10000));
			for (const body of civils.concat(police.map((u) => u.car))) {
				this.drawMesh(this.effects.blob, Mat.chain(this.carRoot(body), Mat.scale(2.65, 1, 1.35)), [1, 1, 1, 0.55]);
			}
			for (const ped of peds) {
				const size = ped.state === 'down' ? 0.75 : 0.34;
				this.drawMesh(this.effects.blob, Mat.chain(Mat.translate(ped.x * CM, 0, ped.y * CM), Mat.scale(size, 1, size)), [1, 1, 1, 0.45]);
			}
			gl.disable(gl.STENCIL_TEST);
			gl.disable(gl.BLEND);

			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			gl.depthMask(true);
			this.drawMesh(this.city.solid);
			this.drawSignals(scene.signalTime !== undefined ? scene.signalTime : time);
			if (scene.car) this.drawCar(scene.car, scene.braking, scene.insideCar);
			if (scene.hero) this.drawHero(scene.hero, time);
			for (const car of civils) this.drawTrafficCar(car);
			for (const unit of police) this.drawPoliceCar(unit, time);
			for (const ped of peds) this.drawPed(ped, time, Math.hypot(ped.x - view.eye.x, ped.y - view.eye.y) < 4000);
			this.drawn = { civils: civils.length, police: police.length, peds: peds.length };

			gl.enable(gl.BLEND);
			gl.depthMask(false);
			// Takipteki polis araçlarının yola vuran ışığı.
			for (const unit of police) {
				if (unit.mode === 'leave') continue;
				const color = Math.floor(time * 5 + unit.id) % 2 ? [1.0, 0.03, 0.02, 0.16] : [0.03, 0.2, 1.0, 0.18];
				this.drawMesh(this.effects.fill, Mat.chain(Mat.translate(unit.car.x * CM, 0.02, unit.car.y * CM), Mat.scale(4.6, 1, 4.6)), color);
			}
			for (const marker of scene.markers || []) this.drawMarker(marker, time);
			gl.depthMask(true);
			gl.disable(gl.BLEND);
		}

		drawMarker(marker, time) {
			const colors = { start: [1.0, 0.55, 0.015], waypoint: [1.0, 0.08, 0.55], safe: [0.03, 0.9, 0.35] };
			const color = colors[marker.kind] || [0.0, 0.72, 0.9];
			const x = marker.x * CM;
			const z = marker.y * CM;
			if (marker.kind === 'vehicle') {
				const height = 2.35 + Math.sin(time * 4) * 0.18;
				this.drawMesh(this.effects.arrow, Mat.chain(Mat.translate(x, height, z), Mat.rotateY(time * 2)), [...color, 0.95]);
				return;
			}
			const radius = marker.radius * CM;
			this.drawMesh(this.effects.fill, Mat.chain(Mat.translate(x, 0, z), Mat.scale(radius, 1, radius)), [...color, 0.14]);
			this.drawMesh(this.effects.ring, Mat.chain(Mat.translate(x, 0, z), Mat.scale(radius, 1, radius)), [...color, 0.85]);
			const width = 0.36 + Math.sin(time * 3) * 0.09;
			this.drawMesh(this.effects.beam, Mat.chain(Mat.translate(x, 0.05, z), Mat.scale(width, 26, width)), [...color, 0.45]);
		}
	}

	root.ViceRender = { Renderer, Mat, buildCity, MeshBuilder };
	if (typeof module !== 'undefined' && module.exports) module.exports = root.ViceRender;
})(typeof self !== 'undefined' ? self : this);
