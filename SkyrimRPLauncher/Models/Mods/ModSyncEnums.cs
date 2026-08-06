namespace SkyrimRPLauncher.Models.Mods;

public enum ModSyncStatus
{
    UpToDate,
    Missing,
    UpdateRequired,
    RepairRequired,
    RemoveRequired,
    Conflict
}

public enum ModSyncOperationType
{
    Download,
    Extract,
    Install,
    Repair,
    Remove,
    Quarantine,
    UpdateLoadOrder,
    Validate
}

public enum ModSyncUiState
{
    Idle,
    Checking,
    Downloading,
    Validating,
    Installing,
    Repairing,
    Ready,
    Error
}

public enum ModTransactionPhase
{
    Preparing,
    Downloading,
    ValidatingPackage,
    Extracting,
    ValidatingFiles,
    BackingUp,
    Installing,
    SyncingLoadOrder,
    FinalValidation,
    Completed,
    Failed,
    RollingBack
}
