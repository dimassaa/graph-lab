#!/usr/bin/env python3
"""
UI smoke test (dev-only). Drives the real page in headless Firefox:
load -> auto BFS -> pause -> jump to end -> run Dijkstra -> select start node ->
run Kruskal -> run colouring -> edit graph (add node, shift-click connect).

Usage:
    python3 -m venv .venv
    .venv/bin/pip install selenium
    .venv/bin/python test/ui_smoke.py [screenshot-dir]

Requires Firefox on PATH (or set FIREFOX_BIN). Selenium Manager fetches
geckodriver on first run. Exits non-zero on a failed assertion.
"""
import json
import os
import pathlib
import sys
import time

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/opencode")
OUT.mkdir(parents=True, exist_ok=True)

PASS = []
FAIL = []


def check(name, condition, detail=""):
    if condition:
        PASS.append(name)
        print(f"PASS  {name}")
    else:
        FAIL.append(f"{name} {detail}")
        print(f"FAIL  {name} {detail}")


def main():
    opts = Options()
    opts.add_argument("-headless")
    opts.add_argument("--width=1440")
    opts.add_argument("--height=900")
    if os.environ.get("FIREFOX_BIN"):
        opts.binary_location = os.environ["FIREFOX_BIN"]
    driver = webdriver.Firefox(options=opts)
    driver.set_window_size(1440, 900)
    errors = []
    try:
        driver.get((ROOT / "index.html").resolve().as_uri())
        time.sleep(1.2)  # auto-BFS starts at 450 ms
        canvas = driver.find_element(By.ID, "canvas")
        driver.save_screenshot(str(OUT / "ui-1-bfs-running.png"))
        check("canvas has a size", canvas.size["width"] > 400 and canvas.size["height"] > 300, str(canvas.size))
        stats = driver.find_element(By.ID, "stats").text
        check("default Petersen graph loaded", stats == "10 nodes · 15 edges", stats)

        step_text = driver.find_element(By.ID, "stepCount").text
        check("auto BFS is running", step_text != "0 / 0", step_text)

        # Jump to the end of BFS and verify the result panel.
        driver.find_element(By.ID, "toEnd").click()
        time.sleep(0.4)
        result = driver.find_element(By.ID, "result").text
        check("BFS result shows distances", "DISTANCE FROM START" in result and "Reachable" in result, result[:200])
        check("pseudocode is highlighted", len(driver.find_elements(By.CSS_SELECTOR, "#trace li.hl")) == 1)
        driver.save_screenshot(str(OUT / "ui-2-bfs-done.png"))

        # Dijkstra.
        driver.execute_script("document.querySelector('[data-algo=dijkstra]').click()")
        time.sleep(0.8)
        driver.find_element(By.ID, "toEnd").click()
        time.sleep(0.3)
        result = driver.find_element(By.ID, "result").text
        check("Dijkstra result shows distances", "Shortest paths" in result or "Distances" in result, result[:200])
        check("Dijkstra used all 10 nodes", "10 / 10" in result, result[:200])
        driver.save_screenshot(str(OUT / "ui-3-dijkstra.png"))

        # Select a node through the canvas (Petersen node 0 is the top vertex),
        # then run Prim from it.
        data = driver.execute_script("return JSON.parse(localStorage.getItem('graph-lab.v1'))")
        rect = driver.execute_script("return document.getElementById('canvas').getBoundingClientRect().toJSON()")
        p0 = data["positions"]["0"]
        w, h = rect["width"], rect["height"]

        def on_canvas(p):
            return 44 + p["x"] * (w - 88), 44 + p["y"] * (h - 88)

        def canvas_action(actions, x, y):
            actions.move_to_element(canvas)
            actions.move_by_offset(int(x - w / 2), int(y - h / 2))

        x0, y0 = on_canvas(p0)
        actions = ActionChains(driver)
        canvas_action(actions, x0, y0)
        actions.click().perform()
        time.sleep(0.3)
        selection = driver.find_element(By.ID, "selection").text
        check("clicking a node selects it", "Node 0" in selection, selection[:120])
        driver.execute_script("document.querySelector('[data-algo=prim]').click()")
        time.sleep(0.5)
        driver.find_element(By.ID, "toEnd").click()
        time.sleep(0.3)
        result = driver.find_element(By.ID, "result").text
        check("Prim reports an MST weight", "Total weight" in result and "Edges used" in result, result[:200])
        driver.save_screenshot(str(OUT / "ui-4-prim.png"))

        # Colouring (includes the exact chromatic number).
        driver.execute_script("document.querySelector('[data-algo=coloring]').click()")
        time.sleep(0.6)
        driver.find_element(By.ID, "toEnd").click()
        time.sleep(0.3)
        result = driver.find_element(By.ID, "result").text
        check("colouring reports exact chi", "Exact χ" in result, result[:250])
        check("Petersen chromatic number is 3", "χ\n3" in result or "Exact χ\n3" in result, result[:250])
        driver.save_screenshot(str(OUT / "ui-5-coloring.png"))

        # Editing: add a node by double-clicking empty space.
        ex, ey = 44 + w * 0.5, 44 + (h - 88) * 0.9
        actions = ActionChains(driver)
        canvas_action(actions, ex, ey)
        actions.double_click().perform()
        time.sleep(0.3)
        stats = driver.find_element(By.ID, "stats").text
        check("double-click adds a node", stats.startswith("11 nodes"), stats)

        # Shift-click node 0 then node 7 to add the missing edge 0–7.
        data = driver.execute_script("return JSON.parse(localStorage.getItem('graph-lab.v1'))")
        p7 = data["positions"]["7"]
        x7, y7 = on_canvas(p7)
        actions = ActionChains(driver)
        actions.key_down(Keys.SHIFT)
        canvas_action(actions, x0, y0)
        actions.click()
        actions.move_by_offset(int(x7 - x0), int(y7 - y0))
        actions.click()
        actions.key_up(Keys.SHIFT).perform()
        time.sleep(0.3)
        stats = driver.find_element(By.ID, "stats").text
        check("shift-click connects two nodes", stats == "11 nodes · 16 edges", stats)

        # Timeline scrubbing backwards must not crash.
        driver.execute_script("document.querySelector('[data-algo=kruskal]').click()")
        time.sleep(0.4)
        slider = driver.find_element(By.ID, "timeline")
        driver.execute_script("arguments[0].value = '2'; arguments[0].dispatchEvent(new Event('input'))", slider)
        time.sleep(0.3)
        check("scrubbing backwards works", driver.find_element(By.ID, "stepCount").text.startswith("2 /"))
        driver.save_screenshot(str(OUT / "ui-6-edited.png"))

        # Every algorithm must produce a result panel on the edited graph.
        driver.find_element(By.ID, "toEnd").click()
        for key in ["components", "bfs", "dfs", "dijkstra", "bellmanFord", "prim",
                    "kruskal", "tarjan", "eulerian", "coloring", "pagerank"]:
            driver.execute_script(f"document.querySelector('[data-algo={key}]').click()")
            time.sleep(0.15)
            driver.find_element(By.ID, "toEnd").click()
            time.sleep(0.1)
            text = driver.find_element(By.ID, "result").text
            check(f"algorithm {key} renders a result", len(text) > 40, text[:80])
            if key == "pagerank":
                driver.save_screenshot(str(OUT / "ui-7-pagerank.png"))
            if key == "tarjan":
                driver.save_screenshot(str(OUT / "ui-8-tarjan.png"))

        # Presets: each must load, and the house must admit an Euler trail.
        for preset, expected_nodes in [("cube", "8 nodes"), ("grid", "16 nodes"), ("k5", "5 nodes"),
                                       ("bridges", "7 nodes"), ("house", "5 nodes")]:
            driver.execute_script(
                "const s=document.getElementById('preset'); s.value=arguments[0];"
                "s.dispatchEvent(new Event('change'))", preset)
            time.sleep(0.25)
            stats = driver.find_element(By.ID, "stats").text
            check(f"preset {preset} loads", stats.startswith(expected_nodes), stats)
            driver.execute_script("document.querySelector('[data-algo=bfs]').click()")
            time.sleep(0.15)
            driver.find_element(By.ID, "toEnd").click()
            time.sleep(0.1)
            check(f"preset {preset} runs BFS", len(driver.find_element(By.ID, "result").text) > 40)

        driver.execute_script(
            "const s=document.getElementById('preset'); s.value='house';"
            "s.dispatchEvent(new Event('change'))")
        time.sleep(0.2)
        driver.execute_script("document.querySelector('[data-algo=eulerian]').click()")
        time.sleep(0.2)
        driver.find_element(By.ID, "toEnd").click()
        time.sleep(0.1)
        house_result = driver.find_element(By.ID, "result").text
        check("house has an Euler trail", "trail (open)" in house_result, house_result[:160])

        try:
            logs = driver.get_log("browser")
            for entry in logs:
                if entry.get("level") in ("SEVERE", "ERROR"):
                    errors.append(entry.get("message"))
        except Exception:
            pass
        check("no severe console errors", not errors, str(errors)[:300])
    finally:
        driver.quit()
    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        print("failures:", *FAIL, sep="\n  ")
        sys.exit(1)


if __name__ == "__main__":
    main()
