using System;
using Windows.ApplicationModel;
using Windows.Graphics.Display;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Microsoft.Web.WebView2.Core;

namespace RoomRise.Uwp
{
    public sealed partial class MainPage : Page
    {
        public MainPage()
        {
            InitializeComponent();
            DisplayInformation.AutoRotationPreferences = DisplayOrientations.Landscape;
            Loaded += OnLoaded;
        }

        private async void OnLoaded(object sender, RoutedEventArgs e)
        {
            try
            {
                await GameView.EnsureCoreWebView2Async();
                string contentRoot = Package.Current.InstalledLocation.Path + "\\Assets\\Web";
                GameView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "roomrise.local", contentRoot, CoreWebView2HostResourceAccessKind.Allow);
                GameView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                GameView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                GameView.Source = new Uri("https://roomrise.local/index.html");
                StatusText.Visibility = Visibility.Collapsed;
            }
            catch (Exception ex)
            {
                StatusText.Text = "RoomRise could not start. Rebuild the web assets and reinstall the package. " + ex.Message;
            }
        }
    }
}
