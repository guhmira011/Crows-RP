using System.Windows;
using Velopack;

namespace SkyrimRPLauncher;

public static class Program
{
    [STAThread]
    public static void Main(string[] args)
    {
        // Deve ser a primeira chamada: hooks de install/update/uninstall do Velopack.
        VelopackApp.Build()
            .SetArgs(args)
            .Run();

        var app = new App();
        app.InitializeComponent();
        app.Run();
    }
}
