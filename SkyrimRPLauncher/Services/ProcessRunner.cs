using System.Diagnostics;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ProcessRunner : IProcessRunner
{
    public ProcessStartResult Start(ProcessStartInfo startInfo)
    {
        try
        {
            var process = Process.Start(startInfo);
            if (process is null)
                return ProcessStartResult.Fail("O sistema não retornou um processo.");

            return ProcessStartResult.Ok(process.Id);
        }
        catch (UnauthorizedAccessException ex)
        {
            return ProcessStartResult.Fail($"Permissão negada: {ex.Message}");
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            return ProcessStartResult.Fail($"Falha Win32 ao iniciar processo: {ex.Message}");
        }
        catch (Exception ex)
        {
            return ProcessStartResult.Fail(ex.Message);
        }
    }
}
