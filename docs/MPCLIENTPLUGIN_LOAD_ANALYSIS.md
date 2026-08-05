# Análise: MpClientPlugin.dll – “no version data / handle 0”

## Sintoma (SKSE)

```text
checking plugin MpClientPlugin.dll
plugin MpClientPlugin.dll (00000000  00000000) no version data 0 (handle 0)
```

SKSE **não** emite `loading plugin "MpClientPlugin"` nem `loaded correctly`.

O mesmo padrão aparece em DLLs que **não** são plugins SKSE (ex.: `msdia140.dll` no mesmo log).

## O que a DLL é de fato

`MpClientPlugin.dll` **não** exporta `SKSEPlugin_Load` / `SKSEPlugin_Query` (confirmado por varredura de strings no binário de staging).

É uma biblioteca de rede carregada **manualmente** pelo SkyrimPlatform:

```cpp
// MpClientPluginApi.cpp
hModule = LoadLibraryA("Data/SKSE/Plugins/MpClientPlugin.dll");
// GetProcAddress: CreateClient, DestroyClient, IsConnected, Tick, Send, ...
```

Registro N-API: `MpClientPluginApi::Register` em `SkyrimPlatform.cpp`.

## handle 0 = falha de load SKSE?

**Sim para SKSE** (não é plugin SKSE). **Não** implica falha da DLL para o SkyMP, desde que o Platform consiga `LoadLibrary` + exports.

Evidência de funcionamento na Etapa 4: servidor recebeu connect + `loginWithSkympIo` (profileId) → rede cliente operacional.

## Address Library / versão

Não há indícios de dependência Address Library nesta DLL (é cliente de protocolo, não hook de engine). Compatibilidade crítica fica no **SkyrimPlatform.dll** (carregou corretamente, handle 18, v2.9.0) e na versão do jogo (1.6.1170).

## Spawn depende dela?

Sim, indiretamente: sem `MpClientPlugin` via Platform, não há `CreateClient`/`Send`/`Tick` → sem connect. Com connect + login observados, a DLL estava usável apesar do aviso SKSE.

## Recomendação

Tratar o aviso SKSE como **esperado / cosmético**, não como causa do “falta PLAYER_JOINED”. Não recompilar sem evidência de `Unable to load MpClientPlugin` no log do Platform.
