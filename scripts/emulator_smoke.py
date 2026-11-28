#!/usr/bin/env python3
"""APK'yı bağlı Android cihaz veya öykünücüye kurar ve gerçek dokunuşlarla sınar.

  python3 scripts/emulator_smoke.py build/ViceWorldMobile-Lite.apk build/smoke

Oyun, "[ViceTest]" ile başlayan günlük satırlarıyla durumunu ve düğme konumlarını bildirir.
Çıktı klasörüne smoke-report.txt, logcat.txt ve ekran görüntüleri yazılır.
"""
import math
import re
import subprocess
import sys
import time
from pathlib import Path

PACKAGE = "com.viceworld.mobile.lite"
ACTIVITY = PACKAGE + "/.MainActivity"
VehicleSpawn = (-350, -2200)


class Failure(Exception):
    pass


def adb(*args, timeout=120, check=True, binary=False):
    result = subprocess.run(["adb", *args], capture_output=True, timeout=timeout)
    if check and result.returncode != 0:
        raise Failure(f"adb {' '.join(args)} -> {result.returncode}: {result.stderr.decode(errors='replace')[-500:]}")
    return result.stdout if binary else result.stdout.decode(errors="replace")


def shell(command, **kwargs):
    return adb("shell", command, **kwargs).strip()


class Log:
    """Arka planda akan logcat dosyası."""

    def __init__(self, path):
        self.path = path
        self.file = open(path, "wb")
        self.process = subprocess.Popen(["adb", "logcat", "-v", "brief"], stdout=self.file, stderr=subprocess.STDOUT)

    def lines(self):
        return self.path.read_text(encoding="utf-8", errors="replace").splitlines()

    def game(self, start=0):
        """Etiketi ViceWorld olan satırlar."""
        return [line for line in self.lines()[start:] if re.match(r"[VDIWEF]/ViceWorld", line)]

    def mark(self):
        return len(self.lines())

    def wait(self, pattern, start=0, timeout=60):
        regex = re.compile(pattern)
        end = time.time() + timeout
        while time.time() < end:
            for line in self.game(start):
                found = regex.search(line)
                if found:
                    return found
            time.sleep(0.5)
        raise Failure(f"günlükte bulunamadı ({timeout} sn): {pattern}")

    def last(self, pattern):
        regex = re.compile(pattern)
        for line in reversed(self.game()):
            found = regex.search(line)
            if found:
                return found
        raise Failure(f"günlükte yok: {pattern}")

    def close(self):
        self.process.terminate()
        try:
            self.process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.process.kill()
        self.file.close()


class Smoke:
    def __init__(self, apk, out):
        self.apk = apk
        self.out = out
        self.report = []
        self.shots = 0
        self.log = None

    def note(self, text):
        print(text, flush=True)
        self.report.append(text)

    def step(self, name, body):
        started = time.time()
        try:
            detail = body()
        except (Failure, subprocess.TimeoutExpired) as error:
            self.note(f"[KALDI] {name}: {error}")
            raise Failure(name)
        suffix = f" - {detail}" if detail else ""
        self.note(f"[GECTI] {name} ({time.time() - started:.1f} sn){suffix}")

    def screenshot(self, name):
        self.shots += 1
        try:
            data = adb("exec-out", "screencap", "-p", binary=True, timeout=60)
            (self.out / f"{self.shots:02d}-{name}.png").write_bytes(data)
        except (Failure, subprocess.TimeoutExpired) as error:
            self.note(f"  uyarı: ekran görüntüsü alınamadı: {error}")

    # ---- Dokunma ----
    def points(self, prefix):
        """Son "prefix ad=x,y ..." satırını ekran koordinatlarına çevirir."""
        line = self.log.last(rf"\[ViceTest\] {prefix} (.*)$").group(1)
        bounds = self.log.last(r"\[ViceTest\] WebViewBounds x=(-?\d+) y=(-?\d+)")
        left, top = int(bounds.group(1)), int(bounds.group(2))
        result = {name: (int(x) + left, int(y) + top) for name, x, y in re.findall(r"(\w+)=(\d+),(\d+)", line)}
        radius = re.search(r"radius=(\d+)", line)
        if radius:
            result["radius"] = int(radius.group(1))
        return result

    def tap(self, point):
        shell(f"input tap {point[0]} {point[1]}")

    def swipe(self, start, end, ms):
        shell(f"input swipe {start[0]} {start[1]} {end[0]} {end[1]} {ms}", timeout=ms / 1000 + 90)

    def key(self, code):
        shell(f"input keyevent {code}")

    def saved(self, start, timeout=60):
        found = self.log.wait(r"\[ViceTest\] Saved money=(\d+) inCar=(\d) car=(-?\d+),(-?\d+)", start, timeout)
        return int(found.group(2)), (int(found.group(3)), int(found.group(4)))

    def launch(self):
        shell(f"am start -W -n {ACTIVITY}", timeout=240)

    def running(self):
        return shell(f"pidof {PACKAGE}", check=False) != ""

    def foreground(self):
        out = shell("dumpsys activity activities", check=False)
        resumed = [line for line in out.splitlines() if "ResumedActivity" in line and "LastResumed" not in line]
        if not resumed:
            raise Failure("ön plandaki etkinlik okunamadı")
        return any(PACKAGE in line for line in resumed)

    def killed_by_system(self, start):
        """Android, uygulamayı bağlı olduğu bir sistem süreci kapandığı için mi sonlandırdı?"""
        return any("Killing" in line and PACKAGE in line and "in dying proc" in line for line in self.log.lines()[start:])

    def launch_to_menu(self, has_save):
        """Uygulamayı açar, ana menüyü bekler ve günlükteki başlangıç satırını döndürür.

        Öykünücüde Google Play Hizmetleri yeniden başlarsa Android ona bağlı uygulamaları da
        kapatır. Yalnızca bu durumda (günlükte açıkça görülür) yeniden açılır ve rapora yazılır.
        """
        for _ in range(3):
            mark = self.log.mark()
            self.launch()
            self.log.wait(rf"MainMenuShown hasSave={has_save}", mark, 240)
            self.log.wait(r"MenuButtons main", mark, 120)
            time.sleep(6)
            if self.running():
                return mark
            if not self.killed_by_system(mark):
                raise Failure("uygulama açıldıktan hemen sonra kapandı")
            self.note("  uyarı: bir sistem süreci kapandığı için Android uygulamayı sonlandırdı; yeniden açılıyor")
            time.sleep(20)
        raise Failure("uygulama üç denemede de sistem tarafından sonlandırıldı")

    # ---- Adımlar ----
    def prepare(self):
        adb("wait-for-device", timeout=300)
        end = time.time() + 300
        while shell("getprop sys.boot_completed", check=False) != "1":
            if time.time() > end:
                raise Failure("cihaz açılışı tamamlanmadı")
            time.sleep(3)
        # Sistem uyarı pencereleri dokunuşları engellemesin.
        shell("settings put global hide_error_dialogs 1", check=False)
        shell("settings put secure immersive_mode_confirmations confirmed", check=False)
        shell("input keyevent 82", check=False)
        shell("wm dismiss-keyguard", check=False)
        info = {
            "Android": shell("getprop ro.build.version.release"),
            "API": shell("getprop ro.build.version.sdk"),
            "Model": shell("getprop ro.product.model"),
            "İşlemci mimarisi": shell("getprop ro.product.cpu.abilist"),
            "Ekran": shell("wm size") + " / " + shell("wm density"),
        }
        for key, value in info.items():
            self.note(f"  {key}: {value}")
        return "cihaz hazır"

    def install(self):
        shell(f"pm uninstall {PACKAGE}", check=False)
        out = adb("install", "-r", str(self.apk), timeout=300)
        if "Success" not in out:
            raise Failure(out[-500:])

    def first_launch(self):
        self.launch_to_menu(0)
        self.screenshot("ana-menu")
        return self.log.last(r"\[ViceTest\] (Ready .*)$").group(1)

    def new_game(self):
        mark = self.log.mark()
        self.tap(self.points("MenuButtons main")["new"])
        self.log.wait(r"SessionStarted continue=0", mark)
        self.log.wait(r"\[ViceTest\] Controls ", mark)
        time.sleep(4)
        self.screenshot("yeni-oyun")

    def traffic_and_sound(self):
        found = self.log.wait(r"\[ViceTest\] Npc cars=(\d+) peds=(\d+)", 0, 90)
        cars, peds = int(found.group(1)), int(found.group(2))
        if cars < 5 or peds < 8:
            raise Failure(f"trafik veya yaya yok: araç={cars} yaya={peds}")
        self.log.wait(r"\[ViceTest\] Audio state=running music=1 sfx=1", 0, 60)
        try:
            level = self.log.wait(r"\[ViceTest\] Audio level=(\d+\.\d+)", 0, 30).group(1)
            sound = f"ses motoru çalışıyor, çıkış düzeyi {level}"
        except Failure:
            sound = "ses motoru çalışıyor; çıkış düzeyi öykünücüde ölçülemedi"
        return f"trafik aracı {cars}, yaya {peds}; {sound}"

    def map_and_gps(self):
        mark = self.log.mark()
        self.tap(self.points("Controls")["map"])  # mini haritaya dokunma
        self.log.wait(r"\[ViceTest\] MapOpened", mark)
        city = self.log.wait(r"\[ViceTest\] MapButtons .*city=(\d+),(\d+);(\d+),(\d+)", mark)
        left, top, right, bottom = map(int, city.groups())
        bounds = self.log.last(r"\[ViceTest\] WebViewBounds x=(-?\d+) y=(-?\d+)")
        target = (int(bounds.group(1)) + int(left + (right - left) * 0.84), int(bounds.group(2)) + int(top + (bottom - top) * 0.74))
        time.sleep(3)
        mark = self.log.mark()
        self.tap(target)
        waypoint = self.log.wait(r"\[ViceTest\] Waypoint x=(-?\d+) y=(-?\d+)", mark)
        x, y = int(waypoint.group(1)), int(waypoint.group(2))
        if x < 5000 or y < 2000:
            raise Failure(f"GPS hedefi dokunulan yerde değil: {x},{y}")
        self.log.wait(r"\[ViceTest\] MapButtons .*clear=", mark)
        time.sleep(4)
        self.screenshot("harita")
        mark = self.log.mark()
        self.tap(self.points("MapButtons")["close"])
        self.log.wait(r"\[ViceTest\] MapClosed", mark)
        time.sleep(4)
        self.screenshot("gps")
        return f"GPS hedefi {x},{y}"

    def walk_to_car(self):
        mark = self.log.mark()
        for attempt in range(1, 16):
            controls = self.points("Controls")
            x, y = controls["stick"]
            self.swipe((x, y), (x, y - int(controls["radius"] * 1.2)), 2500)
            time.sleep(1)
            if any("Interaction BİN" in line for line in self.log.game(mark)):
                self.screenshot("bin-gorunur")
                return f"{attempt} kaydırma"
        raise Failure("BİN düğmesi görünmedi")

    def enter_car(self):
        mark = self.log.mark()
        self.tap(self.points("Controls")["interact"])
        self.log.wait(r"EnteredVehicle", mark)
        time.sleep(3)
        self.screenshot("arac-ici")

    def drive_and_back(self):
        controls = self.points("Controls")
        gas, brake = controls["gas"], controls["brake"]
        # Trafikte kaza yapmamak için kısa gaz, ardından fren.
        self.swipe(gas, gas, 2500)
        self.swipe(brake, brake, 1200)
        self.screenshot("surus")
        mark = self.log.mark()
        self.key(4)  # geri tuşu: duraklat
        self.log.wait(r"\[ViceTest\] Paused", mark)
        in_car, position = self.saved(mark)
        moved = math.dist(position, VehicleSpawn)
        # 2,5 saniye basılı gaz: dokunuş erken iptal edilirse araç bu kadar gidemez.
        if in_car != 1 or moved < 600:
            raise Failure(f"araç ilerlemedi: inCar={in_car} konum={position}")
        self.log.wait(r"MenuButtons pause", mark)
        time.sleep(3)
        self.screenshot("duraklat")
        mark = self.log.mark()
        self.tap(self.points("MenuButtons pause")["music"])
        self.log.wait(r"\[ViceTest\] Settings music=0 sfx=1", mark)
        time.sleep(2)
        mark = self.log.mark()
        self.key(4)
        self.log.wait(r"\[ViceTest\] Resumed", mark)
        return f"araç {moved / 100:.0f} m ilerledi; müzik kapatıldı"

    def background(self):
        time.sleep(2)
        mark = self.log.mark()
        self.key(3)  # ana ekran
        self.log.wait(r"\[ViceTest\] Paused", mark)
        self.saved(mark)
        time.sleep(3)
        if not self.running():
            raise Failure("uygulama arka planda kapandı")
        mark = self.log.mark()
        self.launch()
        time.sleep(6)
        self.tap(self.points("MenuButtons pause")["resume"])
        self.log.wait(r"\[ViceTest\] Resumed", mark)

    def restart_and_continue(self):
        time.sleep(2)
        mark = self.log.mark()
        self.key(4)
        _, before = self.saved(mark)
        shell(f"am force-stop {PACKAGE}")
        time.sleep(3)
        launched = self.launch_to_menu(1)
        self.screenshot("kayitli-menu")
        mark = self.log.mark()
        self.tap(self.points("MenuButtons main")["continue"])
        self.log.wait(r"SessionStarted continue=1", mark)
        self.log.wait(r"\[ViceTest\] Audio state=running music=0 sfx=1", launched)
        self.log.wait(r"\[ViceTest\] Controls ", mark)
        time.sleep(4)
        self.screenshot("devam-et")
        mark = self.log.mark()
        self.key(4)
        in_car, after = self.saved(mark)
        if in_car != 1 or math.dist(before, after) > 20:
            raise Failure(f"kayıt korunmadı: önce {before}, sonra {after}, inCar={in_car}")
        return f"araç konumu ve ses ayarı korundu {after}"

    def leave_car_and_quit(self):
        mark = self.log.mark()
        self.key(4)
        self.log.wait(r"\[ViceTest\] Resumed", mark)
        time.sleep(3)
        mark = self.log.mark()
        self.tap(self.points("Controls")["exit"])
        self.log.wait(r"ExitedVehicle", mark)
        time.sleep(3)
        self.screenshot("aractan-inis")
        mark = self.log.mark()
        self.tap(self.points("Controls")["pause"])
        in_car, _ = self.saved(mark)
        if in_car != 0:
            raise Failure("araçtan iniş kaydedilmedi")
        self.log.wait(r"MenuButtons pause", mark)
        time.sleep(3)
        mark = self.log.mark()
        self.tap(self.points("MenuButtons pause")["music"])
        self.log.wait(r"\[ViceTest\] Settings music=1 sfx=1", mark)
        time.sleep(2)
        mark = self.log.mark()
        self.tap(self.points("MenuButtons pause")["main"])
        self.log.wait(r"MainMenuShown hasSave=1", mark)
        time.sleep(3)
        self.key(4)  # ana menüde geri tuşu uygulamayı kapatır
        end = time.time() + 30
        while self.foreground():
            if time.time() > end:
                raise Failure("ana menüde geri tuşu uygulamayı kapatmadı")
            time.sleep(2)

    def no_errors(self):
        lines = self.log.lines()
        problems = [line for line in lines
                    if re.search(r"ScriptError|AudioError|SettingsError|RenderProcessGone|ANR in " + PACKAGE, line)
                    or re.match(r"E/ViceWorld", line)]
        for index, line in enumerate(lines):
            if "FATAL EXCEPTION" in line and any(PACKAGE in other for other in lines[index:index + 4]):
                problems.append(line)
        if problems:
            raise Failure(" | ".join(problems[:5]))
        return "çökme, ANR veya oyun hatası yok"

    def measurements(self):
        perf = [m.group(1) for line in self.log.game() for m in [re.search(r"\[ViceTest\] ((?:Perf|Density) .*)$", line)] if m]
        self.note("Kare hızı (öykünücü yazılım çizimi; gerçek telefonu temsil etmez):")
        for line in perf[-10:] or ["ölçüm yok"]:
            self.note("  " + line)
        crimes = [m.group(1) for line in self.log.game() for m in [re.search(r"\[ViceTest\] ((?:Crime|Arrested) .*)$", line)] if m]
        self.note("Sürüş sırasında polis olayı: " + ("; ".join(crimes) if crimes else "yok"))

    def memory(self):
        out = shell(f"dumpsys meminfo {PACKAGE}", check=False)
        total = re.search(r"TOTAL(?:\s+PSS)?:?\s+(\d+)", out)
        self.note(f"Bellek (uygulama süreci, PSS; WebView çizim süreci hariç): {int(total.group(1)) / 1024:.0f} MB"
                  if total else "Bellek: ölçülemedi")

    def run(self):
        self.out.mkdir(parents=True, exist_ok=True)
        status = 1
        try:
            self.step("cihaz", self.prepare)
            adb("logcat", "-G", "16M", check=False)
            adb("logcat", "-c", check=False)
            self.log = Log(self.out / "logcat-full.txt")
            self.step("APK kurulumu", self.install)
            self.step("ilk açılış ve ana menü", self.first_launch)
            self.step("dokunarak yeni oyun", self.new_game)
            self.step("trafik, yayalar ve ses", self.traffic_and_sound)
            self.step("mini haritadan harita ve GPS hedefi", self.map_and_gps)
            self.step("sol çubukla arabaya yürüme", self.walk_to_car)
            self.step("araca binme", self.enter_car)
            self.step("gaz, geri tuşuyla duraklatma ve kayıt", self.drive_and_back)
            self.memory()
            self.step("arka plana alma ve geri dönme", self.background)
            self.step("uygulamayı kapatıp DEVAM ET (çevrimdışı kayıt)", self.restart_and_continue)
            self.step("araçtan inme, ana menü ve çıkış", self.leave_car_and_quit)
            self.step("hata denetimi", self.no_errors)
            status = 0
        except Failure:
            self.screenshot("hata")
        except Exception as error:  # beklenmeyen betik hatası da rapora yazılır
            self.note(f"[KALDI] beklenmeyen hata: {error!r}")
        finally:
            if self.log:
                self.measurements()
                self.log.close()
                # Tam günlük büyük olabilir; depoya yalnızca ilgili satırlar konur.
                keep = re.compile(r"ViceWorld|AndroidRuntime|chromium|" + re.escape(PACKAGE))
                lines = [line for line in self.log.lines() if keep.search(line)]
                (self.out / "logcat.txt").write_text("\n".join(lines[-4000:]) + "\n", encoding="utf-8")
                self.log.path.unlink()
            passed = sum(line.startswith("[GECTI]") for line in self.report)
            self.note(f"SONUC: {'BAŞARILI' if status == 0 else 'BAŞARISIZ'} ({passed} adım geçti)")
            (self.out / "smoke-report.txt").write_text("\n".join(self.report) + "\n", encoding="utf-8")
        return status


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sys.exit(Smoke(Path(sys.argv[1]), Path(sys.argv[2])).run())
