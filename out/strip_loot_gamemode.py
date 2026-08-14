from pathlib import Path

p = Path(r"c:\Projeto SKYRP\runtime\docker\skymp-server\gamemode.js")
text = p.read_text(encoding="utf-8")
start = text.find("    try {\n      const attachLoot = require(")
if start < 0:
    start = text.find("    try {\r\n      const attachLoot = require(")
if start < 0:
    raise SystemExit("attachLoot block not found")
end_marker = 'console.warn("[CROWS_LOOT] nao carregado:"'
end = text.find(end_marker, start)
if end < 0:
    raise SystemExit("end marker not found")
# include through the catch closing brace
end = text.find("}", end)
end = text.find("\n", end) + 1
replacement = (
    "    // PoC loot de cadaveres desativada (conflito Activate/SkyMP).\n"
    "    // Mobs + XP permanecem via crows-monsters.\n"
)
p.write_text(text[:start] + replacement + text[end:], encoding="utf-8")
print("gamemode.js patched", start, end)
