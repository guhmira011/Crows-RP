using System.IO;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModSyncPlanner : IModSyncPlanner
{
    public ModSyncPlan BuildPlan(
        ModlistManifest modlist,
        InstalledModsDocument installed,
        string skyrimPath,
        string launcherVersion)
    {
        var plan = new ModSyncPlan { Modlist = modlist };
        var byId = modlist.Mods.ToDictionary(m => m.Id, StringComparer.OrdinalIgnoreCase);
        var installedById = installed.Mods.ToDictionary(m => m.Id, StringComparer.OrdinalIgnoreCase);

        if (VersionCompare.IsBelowMinimum(launcherVersion, modlist.MinimumLauncherVersion))
        {
            plan.Errors.Add(
                $"Launcher {launcherVersion} abaixo do mínimo {modlist.MinimumLauncherVersion}.");
            return plan;
        }

        foreach (var mod in modlist.Mods)
        {
            if (mod.License is null || !mod.License.RedistributionAllowed)
            {
                plan.Errors.Add($"Mod {mod.Id} sem autorização de redistribuição.");
                continue;
            }

            if (string.IsNullOrWhiteSpace(mod.Package.Sha256) || mod.Package.Size <= 0)
            {
                plan.Errors.Add($"Mod {mod.Id} sem package.sha256/size válidos.");
                continue;
            }
        }

        if (plan.Errors.Count > 0)
            return plan;

        // Dependências + ciclos
        var depErrors = ValidateDependencies(modlist.Mods);
        plan.Errors.AddRange(depErrors);
        if (plan.Errors.Count > 0)
            return plan;

        // Conflitos declarados
        foreach (var mod in modlist.Mods)
        {
            foreach (var conflict in mod.Conflicts)
            {
                if (byId.ContainsKey(conflict.ModId))
                {
                    plan.Errors.Add(
                        $"Conflito declarado: {mod.Id} vs {conflict.ModId} — {conflict.Reason}");
                }
            }
        }

        // Ownership de arquivos (overrides explícitos)
        var fileOwners = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var ordered = modlist.Mods.OrderBy(m => m.LoadOrder).ThenBy(m => m.Id, StringComparer.OrdinalIgnoreCase);
        foreach (var mod in ordered)
        {
            foreach (var ov in mod.Overrides.Select(ModHashHelper.NormalizeRel))
            {
                fileOwners[ov] = mod.Id;
            }
        }

        foreach (var mod in modlist.Mods)
        {
            installedById.TryGetValue(mod.Id, out var local);
            var status = Classify(mod, local, skyrimPath);
            plan.Items.Add(new ModSyncPlanItem
            {
                ModId = mod.Id,
                Name = mod.Name,
                TargetVersion = mod.Version,
                Status = status,
                Definition = mod,
                Reason = status.ToString()
            });

            switch (status)
            {
                case ModSyncStatus.Missing:
                case ModSyncStatus.UpdateRequired:
                    plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Download, ModId = mod.Id });
                    plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Extract, ModId = mod.Id });
                    plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Install, ModId = mod.Id });
                    plan.TotalDownloadBytes += mod.Package.Size;
                    break;
                case ModSyncStatus.RepairRequired:
                    plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Download, ModId = mod.Id });
                    plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Extract, ModId = mod.Id });
                    plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Repair, ModId = mod.Id });
                    // Download só se cache miss — tamanho estimado; real decidido no downloader
                    plan.TotalDownloadBytes += mod.Package.Size;
                    break;
                case ModSyncStatus.Conflict:
                    plan.Errors.Add($"Conflito de arquivos no mod {mod.Id}.");
                    break;
            }
        }

        // Remoções: mods no estado local que sumiram da modlist
        foreach (var local in installed.Mods)
        {
            if (!byId.ContainsKey(local.Id))
            {
                plan.Items.Add(new ModSyncPlanItem
                {
                    ModId = local.Id,
                    Status = ModSyncStatus.RemoveRequired,
                    TargetVersion = local.Version,
                    Reason = "Removido da modlist oficial"
                });
                plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Remove, ModId = local.Id });
                plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Quarantine, ModId = local.Id });
            }
        }

        plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.UpdateLoadOrder, ModId = "*" });
        plan.Operations.Add(new ModSyncOperation { Type = ModSyncOperationType.Validate, ModId = "*" });

        // Mods required ausentes no plano inválido
        foreach (var mod in modlist.Mods.Where(m => m.Required))
        {
            var item = plan.Items.FirstOrDefault(i =>
                string.Equals(i.ModId, mod.Id, StringComparison.OrdinalIgnoreCase));
            if (item is null)
                plan.Errors.Add($"Mod obrigatório ausente do plano: {mod.Id}");
        }

        return plan;
    }

    private static ModSyncStatus Classify(ModDefinition mod, InstalledModState? local, string skyrimPath)
    {
        if (local is null)
            return ModSyncStatus.Missing;

        if (!string.Equals(local.Version, mod.Version, StringComparison.OrdinalIgnoreCase) ||
            !ModHashHelper.EqualsHex(local.PackageSha256, mod.Package.Sha256))
            return ModSyncStatus.UpdateRequired;

        // Validação rápida no disco para arquivos registrados
        foreach (var file in local.Files.Where(f => !f.Mutable))
        {
            var full = Path.Combine(skyrimPath, file.RelativePath.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(full))
                return ModSyncStatus.RepairRequired;

            try
            {
                var info = new FileInfo(full);
                if (file.Size > 0 && info.Length != file.Size)
                    return ModSyncStatus.RepairRequired;
            }
            catch
            {
                return ModSyncStatus.RepairRequired;
            }
        }

        return ModSyncStatus.UpToDate;
    }

    private static List<string> ValidateDependencies(IReadOnlyList<ModDefinition> mods)
    {
        var errors = new List<string>();
        var byId = mods.ToDictionary(m => m.Id, StringComparer.OrdinalIgnoreCase);

        foreach (var mod in mods)
        {
            foreach (var dep in mod.Dependencies)
            {
                if (!byId.TryGetValue(dep.ModId, out var target))
                {
                    errors.Add($"Dependência ausente: {mod.Id} → {dep.ModId}");
                    continue;
                }

                if (!ModVersionRange.IsSatisfied(target.Version, dep.VersionRange))
                {
                    errors.Add(
                        $"Versão incompatível: {mod.Id} requer {dep.ModId} {dep.VersionRange}, tem {target.Version}");
                }
            }
        }

        // Ciclos (DFS)
        var visiting = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        bool Dfs(string id, List<string> stack)
        {
            if (visiting.Contains(id))
            {
                errors.Add("Ciclo de dependências: " + string.Join(" → ", stack.Concat(new[] { id })));
                return true;
            }

            if (visited.Contains(id))
                return false;

            visiting.Add(id);
            stack.Add(id);
            if (byId.TryGetValue(id, out var mod))
            {
                foreach (var dep in mod.Dependencies)
                {
                    if (Dfs(dep.ModId, stack))
                        return true;
                }
            }

            stack.RemoveAt(stack.Count - 1);
            visiting.Remove(id);
            visited.Add(id);
            return false;
        }

        foreach (var mod in mods)
            Dfs(mod.Id, new List<string>());

        // Ordenação topológica implícita via LoadOrder; se ciclo, já falhou.
        return errors;
    }
}
