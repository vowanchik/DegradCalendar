import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function checkAndroidPush(root = process.cwd(), required = false) {
  const file = resolve(root, 'android/app/google-services.json');
  if (!existsSync(file)) {
    if (required)
      throw new Error(
        'Для push нужен android/app/google-services.json из Firebase. См. docs/MOBILE-PUSH.md.',
      );
    return false;
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const client = config.client?.find(
    (entry) => entry.client_info?.android_client_info?.package_name === 'com.partyup.app',
  );
  if (
    !config.project_info?.project_id ||
    !config.project_info?.project_number ||
    !client?.client_info?.mobilesdk_app_id ||
    !client.api_key?.some((key) => key.current_key)
  )
    throw new Error(
      'google-services.json должен содержать Firebase Android-приложение com.partyup.app, project ID, sender ID и API key. Скачайте клиентскую конфигурацию заново; серверный ключ здесь не подходит.',
    );
  return true;
}
