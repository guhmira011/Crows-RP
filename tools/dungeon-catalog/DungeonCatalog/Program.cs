using System.Text.Json;
using DungeonCatalog;

var opts = ParseArgs(args);
try
{
    var config = LoadConfig(opts.ConfigPath);

    var dataPath = opts.DataPath
        ?? config.DataPath
        ?? Environment.GetEnvironmentVariable("SKYRIM_DATA_PATH")
        ?? DefaultSteamDataPath();

    var loadOrder = opts.LoadOrder.Count > 0
        ? opts.LoadOrder
        : (config.LoadOrder.Count > 0
            ? config.LoadOrder
            : DefaultLoadOrder());

    if (string.IsNullOrWhiteSpace(dataPath))
    {
        throw new InvalidOperationException(
            "Data path required. Pass --data-path or set SKYRIM_DATA_PATH.");
    }

    if (string.Equals(opts.Mode, "enemy", StringComparison.OrdinalIgnoreCase))
    {
        var enemyOutput = opts.Output
            ?? DefaultEnemyOutputPath();
        if (!Path.IsPathRooted(enemyOutput))
            enemyOutput = Path.GetFullPath(enemyOutput);

        Console.WriteLine($"[enemy-catalog] dataPath={dataPath}");
        Console.WriteLine($"[enemy-catalog] loadOrder={string.Join(", ", loadOrder)}");
        Console.WriteLine($"[enemy-catalog] output={enemyOutput}");

        var enemyRoot = EnemyCatalogGenerator.Generate(dataPath, loadOrder);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(enemyOutput))!);
        File.WriteAllText(enemyOutput, EnemyCatalogGenerator.Serialize(enemyRoot));
        Console.WriteLine(
            $"[enemy-catalog] analyzed={enemyRoot.Stats.Analyzed} SAFE={enemyRoot.Stats.Safe} REVIEW={enemyRoot.Stats.Review} EXCLUDED={enemyRoot.Stats.Excluded} entries={enemyRoot.Entries.Count}");
        Console.WriteLine($"[enemy-catalog] wrote {enemyOutput}");
        return 0;
    }

    if (string.Equals(opts.Mode, "item", StringComparison.OrdinalIgnoreCase)
        || string.Equals(opts.Mode, "items", StringComparison.OrdinalIgnoreCase))
    {
        var itemOutput = opts.Output ?? DefaultItemOutputPath();
        if (!Path.IsPathRooted(itemOutput))
            itemOutput = Path.GetFullPath(itemOutput);

        Console.WriteLine($"[item-catalog] dataPath={dataPath}");
        Console.WriteLine($"[item-catalog] loadOrder={string.Join(", ", loadOrder)}");
        Console.WriteLine($"[item-catalog] output={itemOutput}");

        var itemRoot = ItemCatalogGenerator.Generate(dataPath, loadOrder);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(itemOutput))!);
        File.WriteAllText(itemOutput, ItemCatalogGenerator.Serialize(itemRoot));
        Console.WriteLine(ItemCatalogGenerator.FormatReport(itemRoot));
        Console.WriteLine($"[item-catalog] wrote {itemOutput}");
        return 0;
    }

    var output = opts.Output
        ?? config.Output
        ?? DefaultOutputPath();

    var summaryOutput = opts.SummaryOutput
        ?? config.SummaryOutput
        ?? Path.Combine(Path.GetDirectoryName(output)!, "dungeon-catalog-summary.json");

    // Resolve relative paths against config file / cwd
    if (!Path.IsPathRooted(output))
    {
        output = Path.GetFullPath(output);
    }
    if (!Path.IsPathRooted(summaryOutput))
    {
        summaryOutput = Path.GetFullPath(summaryOutput);
    }

    Console.WriteLine($"[dungeon-catalog] dataPath={dataPath}");
    Console.WriteLine($"[dungeon-catalog] loadOrder={string.Join(", ", loadOrder)}");
    Console.WriteLine($"[dungeon-catalog] output={output}");

    var root = CatalogGenerator.Generate(dataPath, loadOrder);
    var summary = CatalogGenerator.ToSummary(root);

    Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
    File.WriteAllText(output, CatalogGenerator.Serialize(root));
    File.WriteAllText(summaryOutput, CatalogGenerator.SerializeSummary(summary));

    Console.WriteLine(CatalogGenerator.FormatSummaryTable(summary));
    Console.WriteLine($"[dungeon-catalog] wrote {output}");
    Console.WriteLine($"[dungeon-catalog] wrote {summaryOutput}");
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine($"[dungeon-catalog] ERROR: {ex.Message}");
    return 1;
}

static CatalogConfig LoadConfig(string? path)
{
    var candidates = new List<string>();
    if (!string.IsNullOrWhiteSpace(path)) candidates.Add(path);
    candidates.Add(Path.Combine(AppContext.BaseDirectory, "catalog.config.json"));
    candidates.Add(Path.Combine(Directory.GetCurrentDirectory(), "catalog.config.json"));
    candidates.Add(Path.GetFullPath(Path.Combine(
        AppContext.BaseDirectory, "..", "..", "..", "..", "catalog.config.json")));

    foreach (var c in candidates)
    {
        if (File.Exists(c))
        {
            var json = File.ReadAllText(c);
            return JsonSerializer.Deserialize<CatalogConfig>(json, CatalogGenerator.JsonOptions)
                ?? new CatalogConfig();
        }
    }
    return new CatalogConfig();
}

static string? DefaultSteamDataPath()
{
    var p = @"C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data";
    return Directory.Exists(p) ? p : null;
}

static List<string> DefaultLoadOrder() =>
[
    "Skyrim.esm",
    "Update.esm",
    "Dawnguard.esm",
    "HearthFires.esm",
    "Dragonborn.esm",
];

static string DefaultOutputPath()
{
    var fromTools = Path.GetFullPath(Path.Combine(
        Directory.GetCurrentDirectory(),
        "integration", "crows-dungeons", "generated", "dungeon-catalog.json"));
    if (Directory.Exists(Path.GetDirectoryName(fromTools))) return fromTools;

    var fromProject = Path.GetFullPath(Path.Combine(
        AppContext.BaseDirectory, "..", "..", "..", "..", "..", "..",
        "integration", "crows-dungeons", "generated", "dungeon-catalog.json"));
    return fromProject;
}

static string DefaultEnemyOutputPath()
{
    var fromTools = Path.GetFullPath(Path.Combine(
        Directory.GetCurrentDirectory(),
        "integration", "crows-monsters", "generated", "enemy-catalog.json"));
    if (Directory.Exists(Path.GetDirectoryName(fromTools)! )
        || Directory.Exists(Path.Combine(Directory.GetCurrentDirectory(), "integration", "crows-monsters")))
    {
        Directory.CreateDirectory(Path.GetDirectoryName(fromTools)!);
        return fromTools;
    }

    var fromProject = Path.GetFullPath(Path.Combine(
        AppContext.BaseDirectory, "..", "..", "..", "..", "..", "..",
        "integration", "crows-monsters", "generated", "enemy-catalog.json"));
    Directory.CreateDirectory(Path.GetDirectoryName(fromProject)!);
    return fromProject;
}

static string DefaultItemOutputPath()
{
    var fromTools = Path.GetFullPath(Path.Combine(
        Directory.GetCurrentDirectory(),
        "backend", "SkyrimRP-Backend", "app", "data", "generated", "item_catalog.generated.json"));
    if (Directory.Exists(Path.Combine(Directory.GetCurrentDirectory(), "backend", "SkyrimRP-Backend")))
    {
        Directory.CreateDirectory(Path.GetDirectoryName(fromTools)!);
        return fromTools;
    }

    var fromProject = Path.GetFullPath(Path.Combine(
        AppContext.BaseDirectory, "..", "..", "..", "..", "..", "..",
        "backend", "SkyrimRP-Backend", "app", "data", "generated", "item_catalog.generated.json"));
    Directory.CreateDirectory(Path.GetDirectoryName(fromProject)!);
    return fromProject;
}

static CliOpts ParseArgs(string[] args)
{
    var opts = new CliOpts();
    for (var i = 0; i < args.Length; i++)
    {
        var a = args[i];
        switch (a)
        {
            case "--mode":
                opts.Mode = Next(args, ref i);
                break;
            case "--enemy-catalog":
                opts.Mode = "enemy";
                break;
            case "--item-catalog":
                opts.Mode = "item";
                break;
            case "--data-path":
            case "--data-dir":
            case "--dataPath":
            case "--dataDir":
                opts.DataPath = Next(args, ref i);
                break;
            case "--output":
            case "-o":
                opts.Output = Next(args, ref i);
                break;
            case "--summary-output":
                opts.SummaryOutput = Next(args, ref i);
                break;
            case "--plugins":
            case "--load-order":
            case "--loadOrder":
                opts.LoadOrder = Next(args, ref i)
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .ToList();
                break;
            case "--config":
                opts.ConfigPath = Next(args, ref i);
                break;
            case "--help":
            case "-h":
                PrintHelp();
                Environment.Exit(0);
                break;
            default:
                throw new ArgumentException($"Unknown argument: {a}");
        }
    }
    return opts;
}

static string Next(string[] args, ref int i)
{
    if (i + 1 >= args.Length) throw new ArgumentException($"Missing value after {args[i]}");
    i++;
    return args[i];
}

static void PrintHelp()
{
    Console.WriteLine("""
        Dungeon Catalog Generator (Mutagen offline)

        Usage:
          dotnet run --project tools/dungeon-catalog/DungeonCatalog -- [options]

        Options:
          --mode dungeon|enemy|item  Generator mode (default dungeon)
          --enemy-catalog            Alias of --mode enemy
          --item-catalog             Alias of --mode item
          --data-path <path>         Skyrim Data folder (--data-dir alias)
          --load-order a.esm,b.esm   Explicit load order (merge order)
          --plugins a.esm,b.esm      Alias of --load-order
          --output <file>            output json path
          --summary-output <file>    summary json path (dungeon mode)
          --config <file>            catalog.config.json
        """);
}

sealed class CliOpts
{
    public string Mode { get; set; } = "dungeon";
    public string? DataPath { get; set; }
    public string? Output { get; set; }
    public string? SummaryOutput { get; set; }
    public string? ConfigPath { get; set; }
    public List<string> LoadOrder { get; set; } = new();
}
