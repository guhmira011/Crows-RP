/**
 * Auto-preset / client cleaner: only wilderness & dungeon interiors,
 * never city shops, inns, houses, jarl halls, etc.
 */
const DUNGEON_TOKEN =
  /(mine|caves?|ruins?|fort|barrows?|tombs?|crypts?|cairns?|sanctums?|catacombs?|redoubts?|lairs?|hideouts?|dungeons?|labyrinth|blackreach|dimhollow|skuldafn|apocrypha|sovngarde|bleakfalls|embershard|swindlers?den|\bden\d*\b|haltedstream|dustmans?cairn|forsakencave|shadowgreen|northwatch|cidhna|understone|shipwrecks?|wrecks?|grottos?|hollows?|sewers?|dwemer|nordic|reachcliff|yngol|yngvild|volskygge|forelhost|highgate|snapleg|cronvangr|darklight|lostvalley|bloodlet|brokenoath|blindcliff|brinewater|cragwallow|drelas|faldars|gallowsrock|honeystrand|ilinalta|ironback|kagrenzel|knifepoint|liarsretreat|lostknife|mossmother|orocs|pinewatch|rebels?cairn|shriekwind|sightless|silentmoons|southfringe|steepfall|sunderstone|talkingstone|trevas|valtheim|whiteriverwatch|wolfskull|anisescabin|ustengrav|saarthal|volunruud|ragnvald|irkngthand|alftand|mzinchaleft|mzulft|bthardamz|raldbthar|arkngthamz|hillgrund|korvanjund|potemas|rannveig|shroudhearth|silverdrift|snowveil|angarvunde|arcwind|autumnshade|boulderfall|brokenfang|brokenhelm|broodlair|clearpine|crackedtusk|crystaldrift|deadcrone|deepwood|driftshade|duskglow|fellglow|greywater|haemars|halldirs|hob|hunter|lostecho|mistwatch|morvunskar|nilheim|orotheim|redoran|robbers|serpents|shimmermist|stonycreek|tolvalds|valthume|\bcamp\d+)/i;

const SETTLEMENT_BUILDING =
  /(house|inn|farm|trader|warmaidens?|belethor|banneredmare|jorrvaskr|dragonsreach|palace|temple|guardhouse|longhouse|college|shop|store|sleepinggiant|frozenhearth|moorside|frostfruit|winking|beeandbarb|silverblood|arnleif|bitsand|breezehome|proudspire|severin|alchem|apothec|blacksmith|generalgoods|marketplace|jarls|manor|cottage|\bhome\b|barracks|hallof|dragonsreach|carlotta|arcadia|ulfric|bluepalace|drunkenhuntsman|understonekeep|hallofthedead)/i;

/**
 * True when this CELL should receive autoPreset dungeon mobs / client mass-clean.
 */
export function isWildernessDungeonCell(editorId: string | null | undefined): boolean {
  const id = String(editorId || "").trim();
  if (!id) return false;
  if (/^WIDeadBodyCleanupCell$/i.test(id)) return false;
  // Settlement interiors never become auto-dungeons (even if name contains "mine").
  if (SETTLEMENT_BUILDING.test(id)) return false;
  return DUNGEON_TOKEN.test(id);
}
