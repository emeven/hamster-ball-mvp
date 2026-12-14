import os
import sys
import time
from playwright.sync_api import sync_playwright

TARGET_URL = os.environ.get(
    "HAMSTER_URL",
    "http://127.0.0.1:2567",
)
CHROMIUM_BIN = os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium")


def launch_player_browser(p):
    return p.chromium.launch(
        executable_path=CHROMIUM_BIN,
        headless=True,
        args=[
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-webgl",
            "--no-sandbox",
        ],
    )


def main() -> None:
    page_errors: list[str] = []
    results: list[tuple[str, bool, str]] = []

    with sync_playwright() as p:
        # 使用两个独立浏览器实例，真实模拟两台设备前台运行（避免同窗口后台标签页被 rAF 限流）
        b1 = launch_player_browser(p)
        b2 = launch_player_browser(p)
        p1 = b1.new_page(viewport={"width": 1280, "height": 720})
        p2 = b2.new_page(viewport={"width": 1280, "height": 720})

        p1.on("pageerror", lambda e: page_errors.append(f"p1: {e}"))
        p2.on("pageerror", lambda e: page_errors.append(f"p2: {e}"))

        room_code = f"Q{int(time.time()) % 9000 + 1000}"

        # TC-WEB-01: 双设备公网 HTTPS/WSS 同房号配对 + 角色互换 + 开局同步推进 + 双端操作
        p1.goto(TARGET_URL, wait_until="networkidle")
        p2.goto(TARGET_URL, wait_until="networkidle")

        p1.fill("#room-code-input", room_code)
        p1.fill("#nickname-input", "设备A鼠")
        p2.fill("#room-code-input", room_code)
        p2.fill("#nickname-input", "设备B鼠")

        p1.click("#btn-join-online")
        p1.wait_for_selector("#online-lobby:not(.hidden)", timeout=12000)
        p2.click("#btn-join-online")
        p2.wait_for_selector("#online-lobby:not(.hidden)", timeout=12000)

        p1.keyboard.press("F3")
        p1.wait_for_selector("#performance-panel:not([hidden])")
        p1.wait_for_function("document.querySelector('#performance-panel dd').textContent !== '—'")
        p1.keyboard.press("F3")
        assert p1.locator("#performance-panel").is_hidden()
        p1.click("#btn-swap-roles")
        time.sleep(0.25)
        # 回归验证：点击“互换角色”后按空格键不得误触按钮再次互换
        p1.keyboard.press("Space")
        time.sleep(0.15)
        assert "(B鼠)" in p1.locator("#hud-room").inner_text(), "互换后按 Space 不应误触重新互换"
        p1.click("#btn-toggle-ready")
        p2.click("#btn-toggle-ready")
        time.sleep(0.25)
        assert p1.locator("#btn-swap-roles").is_disabled(), "倒计时期间应锁定互换按钮"

        p1.wait_for_selector("#overlay", state="hidden", timeout=12000)
        p2.wait_for_selector("#overlay", state="hidden", timeout=12000)

        time.sleep(0.7)
        m1_start = p1.evaluate("window.__HAMSTER_METRICS__()")
        # 互换后 p1 为 B（弹跳），p2 为 A（左右变道）
        p2.keyboard.press("KeyD")
        p1.keyboard.press("Space")
        time.sleep(0.7)
        for page in (p1, p2):
            page.wait_for_function("""() => {
              const m = window.__HAMSTER_METRICS__();
              return m.rttMs != null && m.serverTick > 0 && m.snapshotHz > 0 &&
                m.pendingInputs === 0 && Math.abs(m.ballX - 2.6) < 0.05;
            }""", timeout=5000)
        m1_mid = p1.evaluate("window.__HAMSTER_METRICS__()")
        m2_mid = p2.evaluate("window.__HAMSTER_METRICS__()")

        dz = abs(m1_mid["ballZ"] - m2_mid["ballZ"])
        ok1 = (
            len(page_errors) == 0
            and m1_mid["ballZ"] > m1_start["ballZ"] + 5
            and dz < 4.5
        )
        results.append(
            (
                "TC-WEB-01",
                ok1,
                f"双设备公网 WSS 实时同步 (p1_z={m1_mid['ballZ']:.1f}m, p2_z={m2_mid['ballZ']:.1f}m, dz={dz:.2f}m, errors={len(page_errors)})",
            )
        )

        # TC-WEB-02: 第 1 局自然结算后，原房再来一局（验证 mapSeed 切换无 ChunkRenderer 崩溃且第 2 局正常推进）
        p1.wait_for_selector("#overlay:not(.hidden)", timeout=25000)
        p2.wait_for_selector("#overlay:not(.hidden)", timeout=25000)
        m_after_r1 = p1.evaluate("window.__HAMSTER_METRICS__()")

        p1.click("#btn-toggle-ready")
        p2.click("#btn-toggle-ready")
        p1.wait_for_selector("#overlay", state="hidden", timeout=12000)
        p2.wait_for_selector("#overlay", state="hidden", timeout=12000)

        time.sleep(1.0)
        m_r2 = p1.evaluate("window.__HAMSTER_METRICS__()")
        ok2 = len(page_errors) == 0 and m_r2["ballZ"] > 8.0 and m_r2["mountedChunks"] <= 10
        results.append(
            (
                "TC-WEB-02",
                ok2,
                f"原房重开第2局顺利推进 (r2_z={m_r2['ballZ']:.1f}m, mountedChunks={m_r2['mountedChunks']}, errors={len(page_errors)})",
            )
        )

        # TC-WEB-03: 第 2 局结算后再开第 3 局，验证跨局 WebGL 显存与 ObjectPool 严格收敛
        p1.wait_for_selector("#overlay:not(.hidden)", timeout=25000)
        p2.wait_for_selector("#overlay:not(.hidden)", timeout=25000)
        m_after_r2 = p1.evaluate("window.__HAMSTER_METRICS__()")

        p1.click("#btn-toggle-ready")
        p2.click("#btn-toggle-ready")
        p1.wait_for_selector("#overlay", state="hidden", timeout=12000)
        p2.wait_for_selector("#overlay", state="hidden", timeout=12000)
        time.sleep(1.2)
        m_r3 = p1.evaluate("window.__HAMSTER_METRICS__()")

        geo_delta_r2_r3 = m_r3["geometries"] - m_after_r2["geometries"]
        tex_delta = m_r3["textures"] - m_after_r1["textures"]
        ok3 = (
            len(page_errors) == 0
            and tex_delta == 0
            and geo_delta_r2_r3 <= 15
            and m_r3["mountedChunks"] <= 10
        )
        results.append(
            (
                "TC-WEB-03",
                ok3,
                f"连续3局 WebGL 显存与对象池收敛 (geometries: R1={m_after_r1['geometries']} -> R2={m_after_r2['geometries']} -> R3={m_r3['geometries']}, textures={m_r3['textures']}, poolCreated={m_r3['poolCreated']}, mounted={m_r3['mountedChunks']})",
            )
        )

        b1.close()
        b2.close()

    failed = 0
    for tc_id, passed, detail in results:
        tag = "PASS" if passed else "FAIL"
        print(f"[{tag}] {tc_id} -> {detail}")
        if not passed:
            failed += 1

    if page_errors:
        print("Page errors:", page_errors)
    print(f"\n[L3 浏览器汇总] 通过 {len(results) - failed}/{len(results)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
