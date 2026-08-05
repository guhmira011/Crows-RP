using SkyrimRPLauncher.Models;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public class UpdateChannelTests
{
    [Theory]
    [InlineData("stable", "stable")]
    [InlineData("BETA", "beta")]
    [InlineData("Development", "development")]
    [InlineData("unknown", "stable")]
    [InlineData("", "stable")]
    [InlineData(null, "stable")]
    public void Normalize_channel(string? input, string expected)
    {
        Assert.Equal(expected, UpdateChannels.Normalize(input));
    }

    [Fact]
    public void Valid_channels()
    {
        Assert.True(UpdateChannels.IsValid("beta"));
        Assert.False(UpdateChannels.IsValid("nightly"));
    }
}
