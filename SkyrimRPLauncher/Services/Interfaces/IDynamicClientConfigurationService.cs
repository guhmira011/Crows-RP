using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

/// <summary>
/// Configuração dinâmica do cliente SkyMP (skymp5-client-settings.txt).
/// Sempre recriada pelo Crows RP — nunca validada por hash/tamanho fixos.
/// </summary>
public interface IDynamicClientConfigurationService
{
    Task<DynamicConfigWriteResult> WriteSkyMpClientSettingsAsync(
        string skyrimPath,
        GameConnectionTicket ticket,
        CancellationToken cancellationToken = default);

    Task<DynamicConfigValidationResult> ValidateSkyMpClientSettingsAsync(
        string filePath,
        GameConnectionTicket ticket,
        CancellationToken cancellationToken = default);
}
