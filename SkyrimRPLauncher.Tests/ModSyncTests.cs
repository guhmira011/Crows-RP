using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class ModSyncTests
{
    private static ModDefinition MakeMod(
        string id,
        string version = "0.1.0",
        bool redistribution = true,
        string sha = "ABC",
        long size = 10,
        ModDependency[]? deps = null,
        ModConflictDecl[]? conflicts = null)
    {
        return new ModDefinition
        {
            Id = id,
            Name = id,
            Version = version,
            Required = true,
            Package = new ModPackageInfo { Sha256 = sha, Size = size },
            Distribution = new ModDistribution { Type = "crows-cdn", PackageUrl = "http://152.243.189.244:8090/mods/x.zip" },
            License = new ModLicense
            {
                Type = "proprietary-crows",
                RedistributionAllowed = redistribution,
                Source = "internal",
                ProofReference = "INT-1"
            },
            Dependencies = deps?.ToList() ?? new(),
            Conflicts = conflicts?.ToList() ?? new(),
            LoadOrder = 100
        };
    }

    private static ModlistManifest MakeList(params ModDefinition[] mods) => new()
    {
        SchemaVersion = 1,
        ModlistVersion = "0.1.0",
        Channel = "beta",
        MinimumLauncherVersion = "0.1.0",
        PluginsTxtOrder = new List<string> { "Skyrim.esm", "Update.esm" },
        Mods = mods.ToList()
    };

    [Fact]
    public void Signature_rejects_license_without_redistribution()
    {
        var svc = new ModManifestSignatureService();
        var list = MakeList(MakeMod("bad", redistribution: false));
        var json = JsonSerializer.Serialize(list);
        Assert.False(svc.VerifyModlist(list, json, out var err));
        Assert.Contains("redistribution", err, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Signature_accepts_valid_schema()
    {
        var svc = new ModManifestSignatureService();
        var list = MakeList(MakeMod("ok"));
        var json = JsonSerializer.Serialize(list);
        Assert.True(svc.VerifyModlist(list, json, out _));
    }

    [Fact]
    public void Planner_marks_missing_and_rejects_bad_license()
    {
        var planner = new ModSyncPlanner();
        var list = MakeList(MakeMod("a"), MakeMod("b", redistribution: false));
        var plan = planner.BuildPlan(list, new InstalledModsDocument(), Path.GetTempPath(), "0.3.0");
        Assert.False(plan.IsValid);
        Assert.Contains(plan.Errors, e => e.Contains("redistribuição", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Planner_detects_update_and_repair()
    {
        var planner = new ModSyncPlanner();
        var mod = MakeMod("fw", "0.1.1", sha: "NEW");
        var list = MakeList(mod);
        var installed = new InstalledModsDocument
        {
            Mods =
            {
                new InstalledModState
                {
                    Id = "fw",
                    Version = "0.1.0",
                    PackageSha256 = "OLD",
                    Files = { new InstalledModFileState { RelativePath = "Data/x.esp", Sha256 = "X", Size = 1 } }
                }
            }
        };
        var plan = planner.BuildPlan(list, installed, Path.GetTempPath(), "0.3.0");
        Assert.True(plan.IsValid);
        Assert.Equal(ModSyncStatus.UpdateRequired, plan.Items[0].Status);
    }

    [Fact]
    public void Planner_detects_dependency_cycle_and_missing()
    {
        var planner = new ModSyncPlanner();
        var a = MakeMod("a", deps: new[] { new ModDependency { ModId = "b", VersionRange = "*" } });
        var b = MakeMod("b", deps: new[] { new ModDependency { ModId = "a", VersionRange = "*" } });
        var plan = planner.BuildPlan(MakeList(a, b), new InstalledModsDocument(), Path.GetTempPath(), "0.3.0");
        Assert.False(plan.IsValid);
        Assert.Contains(plan.Errors, e => e.Contains("Ciclo", StringComparison.OrdinalIgnoreCase));

        var orphan = MakeMod("x", deps: new[] { new ModDependency { ModId = "missing", VersionRange = ">=1.0.0" } });
        var plan2 = planner.BuildPlan(MakeList(orphan), new InstalledModsDocument(), Path.GetTempPath(), "0.3.0");
        Assert.False(plan2.IsValid);
        Assert.Contains(plan2.Errors, e => e.Contains("ausente", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Planner_detects_version_incompatibility()
    {
        var planner = new ModSyncPlanner();
        var fw = MakeMod("fw", "0.1.0");
        var world = MakeMod("world", deps: new[]
        {
            new ModDependency { ModId = "fw", VersionRange = ">=1.0.0 <2.0.0" }
        });
        var plan = planner.BuildPlan(MakeList(fw, world), new InstalledModsDocument(), Path.GetTempPath(), "0.3.0");
        Assert.False(plan.IsValid);
        Assert.Contains(plan.Errors, e => e.Contains("incompatível", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Planner_detects_declared_conflict()
    {
        var planner = new ModSyncPlanner();
        var a = MakeMod("a", conflicts: new[] { new ModConflictDecl { ModId = "b", Reason = "scripts" } });
        var b = MakeMod("b");
        var plan = planner.BuildPlan(MakeList(a, b), new InstalledModsDocument(), Path.GetTempPath(), "0.3.0");
        Assert.False(plan.IsValid);
        Assert.Contains(plan.Errors, e => e.Contains("Conflito", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Planner_blocks_old_launcher()
    {
        var planner = new ModSyncPlanner();
        var list = MakeList(MakeMod("a"));
        list.MinimumLauncherVersion = "9.0.0";
        var plan = planner.BuildPlan(list, new InstalledModsDocument(), Path.GetTempPath(), "0.1.0");
        Assert.False(plan.IsValid);
    }

    [Fact]
    public void PackageService_blocks_zip_traversal()
    {
        var root = Path.Combine(Path.GetTempPath(), "mod-zip-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var zipPath = Path.Combine(root, "evil.zip");
        using (var zs = new FileStream(zipPath, FileMode.Create))
        using (var archive = new ZipArchive(zs, ZipArchiveMode.Create))
        {
            var entry = archive.CreateEntry("../evil.txt");
            using var w = new StreamWriter(entry.Open());
            w.Write("x");
        }

        var staging = Path.Combine(root, "staging");
        var svc = new ModPackageService();
        var result = svc.ExtractSafeAsync(zipPath, staging, null).GetAwaiter().GetResult();
        Assert.False(result.Success);
        Assert.Contains("inseguro", result.Error, StringComparison.OrdinalIgnoreCase);
        try { Directory.Delete(root, true); } catch { /* ignore */ }
    }

    [Fact]
    public void PackageService_extracts_safe_zip_and_validates_hash()
    {
        var root = Path.Combine(Path.GetTempPath(), "mod-zip-ok-" + Guid.NewGuid().ToString("N"));
        var src = Path.Combine(root, "src");
        Directory.CreateDirectory(Path.Combine(src, "Data"));
        var content = Encoding.UTF8.GetBytes("hello-mod");
        var file = Path.Combine(src, "Data", "CrowsTest.esp");
        File.WriteAllBytes(file, content);
        var zipPath = Path.Combine(root, "package.zip");
        ZipFile.CreateFromDirectory(src, zipPath);

        var sha = Convert.ToHexString(SHA256.HashData(content));
        var manifest = new ModFileManifest
        {
            SchemaVersion = 1,
            ModId = "crows-test",
            Version = "0.1.0",
            Files =
            {
                new ModFileEntry
                {
                    RelativePath = "Data/CrowsTest.esp",
                    Size = content.Length,
                    Sha256 = sha,
                    Required = true
                }
            }
        };

        var staging = Path.Combine(root, "staging");
        var svc = new ModPackageService();
        var result = svc.ExtractSafeAsync(zipPath, staging, manifest).GetAwaiter().GetResult();
        Assert.True(result.Success, result.Error);
        Assert.True(File.Exists(Path.Combine(staging, "Data", "CrowsTest.esp")));

        var validation = new ModValidationService();
        var v = validation.ValidateExtractedFilesAsync(staging, manifest).GetAwaiter().GetResult();
        Assert.True(v.Success, string.Join("; ", v.Errors));

        try { Directory.Delete(root, true); } catch { /* ignore */ }
    }

    [Fact]
    public void PackageService_rejects_wrong_internal_hash()
    {
        var root = Path.Combine(Path.GetTempPath(), "mod-zip-bad-" + Guid.NewGuid().ToString("N"));
        var src = Path.Combine(root, "src", "Data");
        Directory.CreateDirectory(src);
        File.WriteAllText(Path.Combine(src, "x.esp"), "abc");
        var zipPath = Path.Combine(root, "package.zip");
        ZipFile.CreateFromDirectory(Path.Combine(root, "src"), zipPath);

        var manifest = new ModFileManifest
        {
            Files =
            {
                new ModFileEntry
                {
                    RelativePath = "Data/x.esp",
                    Size = 3,
                    Sha256 = "DEADBEEF",
                    Required = true
                }
            }
        };
        var staging = Path.Combine(root, "staging");
        var extract = new ModPackageService().ExtractSafeAsync(zipPath, staging, manifest).GetAwaiter().GetResult();
        Assert.True(extract.Success);
        var v = new ModValidationService().ValidateExtractedFilesAsync(staging, manifest).GetAwaiter().GetResult();
        Assert.False(v.Success);

        try { Directory.Delete(root, true); } catch { /* ignore */ }
    }

    [Fact]
    public void IsSafeRelativePath_rejects_absolute_and_reserved()
    {
        Assert.False(ModPackageService.IsSafeRelativePath(@"C:\Windows\x.dll"));
        Assert.False(ModPackageService.IsSafeRelativePath("../Data/x.esp"));
        Assert.False(ModPackageService.IsSafeRelativePath("Data/CON.esp"));
        Assert.True(ModPackageService.IsSafeRelativePath("Data/CrowsFramework.esm"));
    }

    [Fact]
    public void VersionRange_parses_constraints()
    {
        Assert.True(ModVersionRange.IsSatisfied("0.1.0", "*"));
        Assert.True(ModVersionRange.IsSatisfied("0.2.0", ">=0.1.0 <1.0.0"));
        Assert.False(ModVersionRange.IsSatisfied("1.0.0", ">=0.1.0 <1.0.0"));
        Assert.True(ModVersionRange.IsSatisfied("1.2.3", "1.2.3"));
    }

    [Fact]
    public async Task StateService_roundtrips_installed_and_transaction()
    {
        ModSyncPaths.EnsureDirectories();
        var state = new ModStateService();
        var doc = new InstalledModsDocument
        {
            ModlistVersion = "0.1.0",
            Channel = "beta",
            Mods = { new InstalledModState { Id = "fw", Version = "0.1.0", PackageSha256 = "AA" } }
        };
        await state.SaveAsync(doc);
        var loaded = await state.LoadAsync();
        Assert.Equal("0.1.0", loaded.ModlistVersion);
        Assert.Single(loaded.Mods);

        var tx = new ModTransactionState
        {
            TransactionId = Guid.NewGuid().ToString("N"),
            Phase = ModTransactionPhase.Installing,
            StartedAt = DateTimeOffset.UtcNow
        };
        await state.SaveActiveTransactionAsync(tx);
        var loadedTx = await state.LoadActiveTransactionAsync();
        Assert.NotNull(loadedTx);
        Assert.Equal(ModTransactionPhase.Installing, loadedTx!.Phase);
        await state.ClearActiveTransactionAsync();
        Assert.Null(await state.LoadActiveTransactionAsync());
    }

    [Fact]
    public async Task PluginLoadOrder_writes_and_validates()
    {
        // Write to real AppData path — use unique backup; validate roundtrip via service
        var svc = new PluginLoadOrderService(new NullLogger());
        var order = new[] { "Skyrim.esm", "Update.esm", "CrowsFramework.esm" };
        await svc.WriteAsync(order);
        Assert.True(await svc.ValidateAsync(order));
        Assert.True(File.Exists(svc.GetPluginsTxtPath()));
        Assert.True(File.Exists(svc.GetLoadOrderTxtPath()));
    }

    [Fact]
    public void Compatibility_accepts_fileversion_with_trailing_zero()
    {
        var list = MakeList(MakeMod("a"));
        list.SupportedSkyrimVersions = new List<string> { "1.6.1170" };
        var v = new ModValidationService().ValidateCompatibility(list, "1.6.1170.0", "1.6.1170", null);
        Assert.True(v.Success, string.Join("; ", v.Errors));
        Assert.True(ModValidationService.IsVersionSupported("1.6.1170.0", new[] { "1.6.1170" }));
        Assert.Equal("1.6.1170", ModValidationService.NormalizeGameVersion("1.6.1170.0"));
    }

    [Fact]
    public void Compatibility_blocks_wrong_skyrim_version()
    {
        var list = MakeList(MakeMod("a"));
        list.SupportedSkyrimVersions = new List<string> { "1.6.1170" };
        var v = new ModValidationService().ValidateCompatibility(list, "1.5.97", "1.6.1170", null);
        Assert.False(v.Success);
    }

    private sealed class NullLogger : ILoggingService
    {
        public void Info(string message) { }
        public void Warning(string message) { }
        public void Error(string message, Exception? exception = null) { }
    }
}
