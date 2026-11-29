# Сборка и необязательная подпись PartyUp для Windows

## Обычный выпуск без сертификата

```powershell
pnpm package:win
```

Команда собирает production-интерфейс и portable-приложение Windows x64 без подписи издателя. Сертификат, SignPath и ключ активации не требуются. `pnpm package:win:unsigned` оставлена как совместимый вариант той же команды.

Промежуточные файлы находятся в `release/windows-unsigned/`. После проверки имени PartyUp и версии во внутреннем и внешнем EXE скрипт копирует результат в `release/PartyUp-<версия>-Windows.exe` и обновляет только соответствующую строку в `release/SHA256SUMS.txt`. Приложению нужен общий сервер PartyUp; сервер не входит в EXE.

Перед публикацией можно проверить все подготовленные файлы без обращения к GitHub:

```powershell
powershell -NoProfile -File scripts/publish-release.ps1 -Version 0.3.1 -ValidateOnly
```

Нужны Windows EXE, Android APK, серверный ZIP и `SHA256SUMS.txt` одной версии. Проверяются контрольные суммы и Windows-метаданные. Обычная публикация дополнительно требует чистую рабочую копию, HEAD и тег релиза на одном коммите и соответствие коммита/тега GitHub. Подпись Windows не является обязательной; подпись Android остаётся необходимой для установки и обновления APK.

Отсутствие подписи не отключает функции PartyUp и не вводит ограничения по сроку работы. Windows может показать предупреждение SmartScreen или неизвестного издателя; политика конкретного устройства может запретить запуск неподписанных файлов. [Описание Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

## Дополнительный режим с подписью

Если сертификат появится в будущем, подпись включается только явным параметром:

```powershell
$env:WIN_CSC_LINK = 'C:\Private\publisher-code-signing.pfx'
powershell -NoProfile -File scripts/package-windows.ps1 -Signed
```

Другой вариант — `PARTYUP_WINDOWS_CERT_SHA1` с отпечатком сертификата в хранилище Windows. Режим `-Signed` требует доступный сертификат и проверяет Authenticode, назначение сертификата и timestamp во внутреннем и внешнем EXE. Пароль вводится скрыто или передаётся через `WIN_CSC_KEY_PASSWORD` / `CSC_KEY_PASSWORD` в окружении. Закрытые ключи и пароли не должны попадать в исходники или релиз.

Обычная команда без `-Signed` не ищет сертификат автоматически и не пытается подписывать приложение.
