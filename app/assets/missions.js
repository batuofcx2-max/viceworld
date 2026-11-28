// data/missions.json dosyasından üretilir: python3 scripts/make_assets.py
(function (root) {
const data = {
	"version": 1,
	"missions": [
		{
			"id": "m01_eve_donus",
			"type": "main",
			"title": "Eve Dönüş",
			"description": "Beş yıl sonra Porto Mercan'a döndün. Eski dostun Deniz, limana yetişmesi gereken bir paket için yardım istiyor.",
			"prerequisite": "",
			"reward": 1500,
			"start": {
				"x": -3700,
				"y": -3700
			},
			"objectives": [
				{
					"type": "enter_vehicle",
					"text": "Yol kenarındaki arabaya bin."
				},
				{
					"type": "drive_to",
					"text": "Paketi liman deposunun önüne götür.",
					"x": 14800,
					"y": 16800,
					"radius": 700
				},
				{
					"type": "reach_foot",
					"text": "Arabadan in ve depo sahasına yürü.",
					"x": 16800,
					"y": 16800,
					"radius": 350
				}
			]
		},
		{
			"id": "m02_zaman_dar",
			"type": "timed",
			"title": "Zaman Dar",
			"description": "Depodaki evraklar, Valente'nin adamlarından önce üç adrese bırakılmalı.",
			"prerequisite": "m01_eve_donus",
			"reward": 2500,
			"start": {
				"x": 17600,
				"y": 17600
			},
			"objectives": [
				{
					"type": "enter_vehicle",
					"text": "Arabaya bin."
				},
				{
					"type": "drive_to",
					"text": "Birinci adres: kavşağa yetiş.",
					"x": 14800,
					"y": -7400,
					"radius": 700,
					"timeLimit": 75
				},
				{
					"type": "drive_to",
					"text": "İkinci adres: şehrin öbür ucundaki kavşak.",
					"x": -14800,
					"y": -7400,
					"radius": 700,
					"timeLimit": 75
				},
				{
					"type": "drive_to",
					"text": "Son adres: meydanın yanındaki cadde.",
					"x": -3700,
					"y": 0,
					"radius": 700,
					"timeLimit": 60
				}
			]
		},
		{
			"id": "y01_korfez_turu",
			"type": "race",
			"title": "Körfez Turu",
			"description": "Mahalle yarışçıları dış çevre yolunda süre tutuyor. Dört kontrol noktasını yetiştir.",
			"prerequisite": "m01_eve_donus",
			"reward": 3000,
			"start": {
				"x": -11100,
				"y": 11100
			},
			"objectives": [
				{
					"type": "enter_vehicle",
					"text": "Arabaya bin."
				},
				{
					"type": "drive_to",
					"text": "Kontrol noktası 1/4",
					"x": -22200,
					"y": 22200,
					"radius": 800,
					"timeLimit": 90
				},
				{
					"type": "drive_to",
					"text": "Kontrol noktası 2/4",
					"x": -22200,
					"y": -22200,
					"radius": 800,
					"timeLimit": 55
				},
				{
					"type": "drive_to",
					"text": "Kontrol noktası 3/4",
					"x": 22200,
					"y": -22200,
					"radius": 800,
					"timeLimit": 55
				},
				{
					"type": "drive_to",
					"text": "Kontrol noktası 4/4",
					"x": 22200,
					"y": 7400,
					"radius": 800,
					"timeLimit": 40
				}
			]
		}
	]
};
if (typeof module !== 'undefined' && module.exports) module.exports = data;
else root.ViceMissions = data;
})(typeof self !== 'undefined' ? self : this);
