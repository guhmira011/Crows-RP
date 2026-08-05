using SkyrimRPLauncher.Models;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public class VersionCompareTests
{
    [Theory]
    [InlineData("0.1.1", "0.1.0", true)]
    [InlineData("0.2.0", "0.1.9", true)]
    [InlineData("1.0.0", "0.9.9", true)]
    [InlineData("0.1.0", "0.1.0", false)]
    [InlineData("0.1.0", "0.1.1", false)]
    public void IsNewer_works(string candidate, string current, bool expected)
    {
        Assert.Equal(expected, VersionCompare.IsNewer(candidate, current));
    }

    [Theory]
    [InlineData("0.1.0", "0.2.0", true)]
    [InlineData("0.2.0", "0.2.0", false)]
    [InlineData("0.2.1", "0.2.0", false)]
    [InlineData("0.1.0", null, false)]
    public void IsBelowMinimum_works(string installed, string? minimum, bool expected)
    {
        Assert.Equal(expected, VersionCompare.IsBelowMinimum(installed, minimum));
    }

    [Fact]
    public void Invalid_versions_compare_safely()
    {
        Assert.True(VersionCompare.Compare(null, "1.0.0") < 0);
        Assert.True(VersionCompare.Compare("1.0.0", "bad") > 0);
    }
}
