using System.Windows;
using System.Windows.Threading;
using Microsoft.Extensions.DependencyInjection;
using SkyrimRPLauncher.Configuration;
using SkyrimRPLauncher.Services.Interfaces;
using SkyrimRPLauncher.ViewModels;
using SkyrimRPLauncher.Views;

namespace SkyrimRPLauncher;

public partial class App : Application
{
    private ServiceProvider? _services;
    private DateTime _lastUiErrorDialogUtc = DateTime.MinValue;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        DispatcherUnhandledException += OnDispatcherUnhandledException;
        AppDomain.CurrentDomain.UnhandledException += OnUnhandledException;
        TaskScheduler.UnobservedTaskException += OnUnobservedTaskException;

        var services = new ServiceCollection();
        services.AddLauncherServices();
        services.AddTransient<MainViewModel>();
        services.AddTransient<MainWindow>();
        _services = services.BuildServiceProvider();

        var logger = _services.GetRequiredService<ILoggingService>();
        var window = _services.GetRequiredService<MainWindow>();
        MainWindow = window;
        window.Show();

        logger.Info("Interface principal exibida.");
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _services?.Dispose();
        base.OnExit(e);
    }

    private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        try
        {
            _services?.GetService<ILoggingService>()?.Error("Exceção não tratada na UI.", e.Exception);
        }
        catch
        {
            // ignore
        }

        // Evita cascata de MessageBox quando o layout falha por item (ex.: ListBox virtualizado).
        var now = DateTime.UtcNow;
        if (now - _lastUiErrorDialogUtc > TimeSpan.FromSeconds(3))
        {
            _lastUiErrorDialogUtc = now;
            MessageBox.Show(
                "Ocorreu um erro inesperado. Detalhes foram registrados nos logs.",
                "Skyrim RP Launcher",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }

        e.Handled = true;
    }

    private void OnUnhandledException(object sender, UnhandledExceptionEventArgs e)
    {
        try
        {
            if (e.ExceptionObject is Exception ex)
                _services?.GetService<ILoggingService>()?.Error("Exceção não tratada no domínio.", ex);
        }
        catch
        {
            // ignore
        }
    }

    private void OnUnobservedTaskException(object? sender, UnobservedTaskExceptionEventArgs e)
    {
        try
        {
            _services?.GetService<ILoggingService>()?.Error("Exceção não observada em Task.", e.Exception);
            e.SetObserved();
        }
        catch
        {
            // ignore
        }
    }
}
