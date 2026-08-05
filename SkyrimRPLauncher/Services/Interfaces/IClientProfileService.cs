using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

/// <summary>
/// Prepara/valida arquivos gerenciados pelo Crows RP na instalação do Skyrim.
/// Obrigatório antes de JOGAR — sem opção de ignorar.
/// </summary>
public interface IClientProfileService
{
    /// <summary>
    /// Valida, faz backup de conflitos, repara e revalida.
    /// Só retorna Success=true quando todos os arquivos obrigatórios batem com o manifesto.
    /// </summary>
    Task<ClientPrepareResult> EnsureReadyAsync(
        string skyrimPath,
        CancellationToken cancellationToken = default);
}
