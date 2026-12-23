# Synapse Lab Console 설치 안내

Synapse Lab 서버 연계 버전용 관리자 서버와 관리 콘솔입니다. 실행 파일 하나에 콘솔이 들어 있습니다.

## 준비

- Linux(systemd, `runuser` 포함). 컨테이너는 아래 "컨테이너" 참고.
- 사내 CA가 발급한 서버 인증서(TLS는 앞단 프록시가 종단합니다).
- 키 파일을 DB·파일 저장소와 **다른 곳**에 보관할 수 있는 백업 위치 2곳.

## 설치

```sh
tar xzf synapse-lab-console-<버전>-<대상>.tar.gz
cd synapse-lab-console-<버전>-<대상>
sudo ./install.sh
```

`install.sh`가 하는 일: 체크섬 확인, 서비스 사용자 `synapse-lab` 생성, 디렉터리 생성, 설정 파일 작성,
마스터 키·DB 초기화(`init`), systemd 유닛 등록. 서비스는 **아직 시작하지 않습니다.**

| 경로 | 내용 |
|---|---|
| `/opt/synapse-lab-console/bin/synapse-lab-console` | 실행 파일 |
| `/etc/synapse-lab-console/synapse-lab-console.env` | 설정(경로, 주소) |
| `/etc/synapse-lab-console/keys/master.key` | **마스터 키**(0600, 소유자 `synapse-lab`) |
| `/var/lib/synapse-lab-console/` | DB(`synapse-lab-console.sqlite`)와 암호문 파일(`blobs/`) |
| `/usr/local/bin/synapse-lab-console-ctl` | 설정을 적용해 서비스 사용자로 하위 명령을 실행하는 도구 |

## 처음 시작

1. **마스터 키를 바로 백업합니다.** 이 파일을 잃으면 저장된 스킬·아티팩트를 복구할 수 없습니다.
   DB·파일 저장소 백업과 같은 곳에 두지 마세요.
2. 첫 시스템 관리자를 만듭니다. 비밀번호는 명령줄이 아니라 표준 입력으로 받습니다(`-`).

   ```sh
   sudo synapse-lab-console-ctl bootstrap-admin <아이디> "<이름>" -
   ```
3. 시작하고 확인합니다.

   ```sh
   sudo systemctl start synapse-lab-console
   curl -fsS http://127.0.0.1:8080/healthz      # 프로세스
   curl -fsS http://127.0.0.1:8080/readyz       # DB·파일 저장소·마스터 키
   ```
4. 관리 콘솔: `https://<서버>/console/`

## TLS

서버는 `127.0.0.1:8080`에서 HTTP만 받습니다. `/opt/synapse-lab-console/nginx-synapse-lab-console.conf.example`을
참고해 사내 CA 인증서로 HTTPS를 종단하세요. 업로드 한도(스킬 40 MiB)보다 큰 `client_max_body_size`가 필요합니다.

nginx의 기본 접근 로그 형식은 쿼리 문자열과 Referer까지 남겨 검색한 이름이 기록될 수 있습니다. 예시의 `log_format`과 `access_log`를
함께 옮기세요. 이미 설치한 서버의 nginx 설정은 업그레이드해도 바뀌지 않으므로 직접 고쳐야 합니다.
nginx의 오류 로그(`error_log`)는 형식을 바꿀 수 없어, 프록시 오류가 난 요청의 쿼리 문자열이 남을 수 있습니다.

## 로그

서버는 로그를 표준 출력으로만 내보냅니다. 보관과 삭제는 journald(`journald.conf`의 `SystemMaxUse`, `MaxRetentionSec`)나
컨테이너 런타임의 로그 설정이 맡습니다. 모든 요청의 접근 기록은 앞단 프록시가 남깁니다.

```sh
sudo journalctl -u synapse-lab-console --since today      # 컨테이너: docker logs <이름>
sudo journalctl -u synapse-lab-console | grep req_...     # 요청 ID로 찾기
```

- 실패한 요청(`5xx`)은 `ERROR`, 3초 이상 걸린 요청은 `WARN`으로 한 줄씩 남습니다. 큰 스킬을 느린 망에서 올리면 정상이어도 `WARN`이 남을 수 있습니다.
- 내부 오류는 같은 요청 ID로 원인(`cause`)도 남깁니다. 자주 볼 수 있는 원인은 다음과 같습니다.

  | `cause` | 뜻 |
  |---|---|
  | `database error 5: database is locked` | 다른 작업이 DB를 오래 잡고 있음. 백업 도구나 다른 프로세스가 DB 파일을 쓰는지 확인 |
  | `database error 13: database or disk is full`, `… (os error 28)` | 디스크 공간 부족 |
  | `… (os error 13)` | 데이터 폴더 권한 문제 |
  | `ciphertext file … not found` | `blobs/`의 파일이 없음. 백업에서 복구 필요 |
  | `crypto error DecryptionFailed` | 마스터 키가 다르거나 파일이 손상됨 |

- 모든 응답의 `X-Request-Id` 헤더에 요청 ID가 있습니다. 브라우저 개발자 도구나 nginx 접근 로그에서 확인해 서버 로그에서 찾습니다.
- 한 줄에는 메서드, 라우트 형태, 상태 코드, 오류 코드, 처리 시간, 로그인한 사용자의 ID만 있습니다. 실제 경로, 쿼리, 본문, 접속 IP는 남기지 않습니다.
- 잠시 모든 요청을 보려면 설정 파일의 `RUST_LOG`를 `info,synapse_lab_api::request_log=debug`로 바꾸고 재시작합니다. 클라이언트가 약 60초마다 상태를 확인하므로 줄 수가 많습니다.

## 백업

```sh
sudo synapse-lab-console-ctl backup /mnt/backup/synapse-lab-$(date +%F)
sudo synapse-lab-console-ctl verify-backup /mnt/backup/synapse-lab-<날짜>
```

- 서버를 멈추지 않고 실행할 수 있습니다(일관된 DB 스냅샷 + 참조된 암호문 파일).
- 백업 폴더는 비어 있거나 없는 곳이어야 하며, 실행 중 실패하면 만들다 만 폴더를 지웁니다.
- **백업에는 마스터 키가 들어 있지 않습니다.** `/etc/synapse-lab-console/keys/master.key`를 따로 보관하세요.
- 백업 파일은 암호문과 메타데이터(사용자·감사 로그 포함)입니다. 접근 권한을 제한하세요.

## 복구(새 서버 또는 장애 후)

1. 같은 버전 이상의 패키지를 **키와 DB를 만들지 않는 옵션**으로 설치합니다.

   ```sh
   sudo ./install.sh --no-init
   ```

2. **별도 보관한** 마스터 키 파일을 되돌립니다.

   ```sh
   sudo install -m 0600 -o synapse-lab -g synapse-lab /안전한/곳/master.key /etc/synapse-lab-console/keys/master.key
   ```
3. 복구합니다. 복구는 기존 데이터를 덮어쓰지 않고, 키가 복구한 데이터를 여는지 확인한 뒤에만 성공합니다.
   실패하면 만든 파일을 모두 되돌립니다.

   ```sh
   sudo synapse-lab-console-ctl restore /mnt/backup/synapse-lab-<날짜>
   sudo systemctl start synapse-lab-console
   ```
4. 로그인과 스킬 열람을 확인합니다.

복구 리허설은 운영 전과 정기적으로 새 호스트에서 해 보세요.

## 업그레이드

> **스킬 승인:** 게시한 스킬 버전은 관리자가 콘솔 `결재 > 콘텐츠 결재`에서 승인해야 공유됩니다.
> 이 기능이 없던 버전에서 올리면 데이터베이스가 첫 시작 때 이관되며, 이미 배포 중이거나 차단한 버전과 공유 링크는 그대로 유지됩니다.
> 이관한 데이터베이스는 이전 실행 파일로 열 수 없으므로, 되돌리려면 업그레이드 전 백업을 복구해야 합니다.
>
> **자동 삭제 주의:** 반려되었거나 처리되지 않은 가입 신청과 반려·취소된 스킬 요청의 자동 삭제는 기본으로 켜져 있고 보존 기간은 90일입니다.
> 이 기능이 없던 버전에서 올리면 첫 시작 때 90일이 지난 신청이 삭제되며 되돌릴 수 없습니다.
> 남겨야 한다면 업그레이드 전에 백업하고, 시작 후에는 콘솔 `설정 > 데이터 보존`에서 끄거나 기간을 조정하세요.

```sh
sudo synapse-lab-console-ctl backup /mnt/backup/before-upgrade
tar xzf synapse-lab-console-<새 버전>-<대상>.tar.gz && cd synapse-lab-console-<새 버전>-<대상>
sudo ./install.sh        # 설정·키·데이터는 그대로 두고 실행 파일만 교체한 뒤 재시작
```

## 컨테이너

`packaging/Dockerfile` 머리말의 순서를 따릅니다. 데이터와 키는 **서로 다른 볼륨**입니다.
컨테이너 안에서 서버는 `0.0.0.0:8080`으로 열리므로 게시 주소를 `127.0.0.1`로 제한하거나 사내망 프록시 뒤에 두세요.
`GET /healthz`(생존), `GET /readyz`(준비)를 프로브로 사용합니다.

## 알려진 제한

- 서버가 TLS를 직접 처리하지 않습니다(프록시 필요).
- 가입·재신청·로그인은 접속 주소별로 횟수를 제한합니다(메모리에서 세므로 재시작하면 초기화됩니다). 프록시 뒤에서는 `SYNAPSE_LAB_TRUSTED_PROXIES`에 프록시 주소를 적어야 실제 접속자별로 셉니다. 적지 않으면 모두 프록시 한 주소로 보여 한 사무실이 한도를 함께 쓰고, 프록시가 아닌 곳이 보낸 `X-Forwarded-For`는 무시됩니다(`설정 > 서버 정보`에서 확인).
- 감사 로그에는 클라이언트 IP를 기록하지 않습니다.
- 자동 정리는 반려·미처리 가입 신청에만 있습니다. 만료·삭제된 다른 항목을 정리하는 작업은 아직 없습니다.
- 마스터 키 교체 명령은 아직 없습니다.
