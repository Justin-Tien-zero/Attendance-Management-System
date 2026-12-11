## MODIFIED Requirements

### Requirement: 郵件模板與語系

系統 SHALL 以模板產生郵件內容，每個模板 MUST 具備系統所有支援語系的版本。

寄送時，系統 SHALL 依收件者的語系偏好選擇對應模板；收件者尚無語系偏好時，SHALL 使用環境變數指定的預設語系。

郵件內容 MUST 包含純文字版本，MAY 另含 HTML 版本。

模板中的日期時間 MUST 以 `Asia/Taipei` 時區呈現。

#### Scenario: 寄給英文語系的收件者

- **WHEN** 收件者的語系偏好為英文
- **THEN** 郵件的主旨與內文皆為英文

#### Scenario: 寄給日文語系的收件者

- **WHEN** 收件者的語系偏好為日文
- **THEN** 郵件的主旨與內文皆為日文

#### Scenario: 收件者無語系偏好

- **WHEN** 新建立的使用者尚未設定語系偏好
- **THEN** 郵件以環境變數指定的預設語系寄出
