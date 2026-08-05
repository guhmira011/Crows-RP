using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface ISkyMpDetectionService
{
    Task<IReadOnlyList<SkyMpCandidate>> DetectCandidatesAsync(CancellationToken cancellationToken = default);
    SkyMpCandidate Validate(string? clientPath, string? executablePath, string? workingDirectory = null);
}
