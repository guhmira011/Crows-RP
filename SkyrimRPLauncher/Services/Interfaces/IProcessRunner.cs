using System.Diagnostics;
using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IProcessRunner
{
    ProcessStartResult Start(ProcessStartInfo startInfo);
}
