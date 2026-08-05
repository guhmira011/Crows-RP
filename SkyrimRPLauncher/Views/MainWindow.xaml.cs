using System.Windows;
using System.Windows.Input;
using System.Windows.Media.Animation;
using SkyrimRPLauncher.ViewModels;

namespace SkyrimRPLauncher.Views;

public partial class MainWindow : Window
{
    private readonly MainViewModel _viewModel;

    public MainWindow(MainViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        DataContext = _viewModel;
        Loaded += OnLoaded;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        if (FindResource("FadeInStoryboard") is Storyboard storyboard)
            storyboard.Begin(this);

        await _viewModel.InitializeAsync().ConfigureAwait(true);
    }

    private void OnMessageClick(object sender, MouseButtonEventArgs e)
    {
        if (_viewModel.DismissMessageCommand.CanExecute(null))
            _viewModel.DismissMessageCommand.Execute(null);
    }
}
