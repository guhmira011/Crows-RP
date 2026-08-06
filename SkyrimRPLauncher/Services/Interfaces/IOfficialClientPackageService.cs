using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

/// <summary>
/// Garante o pacote oficial em %LocalAppData%\CrowsRP\ClientProfile\official\current
/// via download HTTP (produção). Não usa workspace/staging.
/// </summary>
public interface IOfficialClientPackageService
{
    Task<OfficialPackageEnsureResult> EnsureOfficialPackageAsync(
        CancellationToken cancellationToken = default);

    Task<OfficialPackageValidationResult> ValidateOfficialClientPackageAsync(
        string? officialRoot = null,
        CancellationToken cancellationToken = default);
}
