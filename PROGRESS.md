# healing-village 진행 상황 정리 (세션 인계 문서)

마지막 업데이트: 2026-12-18. 이전 세션(2026-12-14) 이후 진행된 작업을 이어서 기록함 (기존 내용은 그대로 두고 아래에 새 섹션 추가).

## 게임 컨셉
- 동물의 숲 느낌의 힐링 게임. 친구들끼리 만나서 캐릭터로 돌아다니며 채팅.
- 지금은 **겨울 테마** (눈 덮인 산, 얼어붙은 호수).
- 앞으로 이 하나의 맵 위에서 여러 콘텐츠(등산/썰매/낚시/케이블카/동굴/비행/집 꾸미기)를 즐기는 "테마파크형 오픈월드"로 확장할 계획. 로드맵은 맨 아래 참고.
- 플랫폼: 웹 먼저, 이후 앱 확장 예정. **(이번 세션에 Unity Technologies 공식 skill 39개를 설치함 — `unity-client` 폴더로 Unity 포팅/확장을 염두에 두고 있는 것으로 보임, 아래 "Unity CLI" 섹션 참고.)**

## 프로젝트 위치 & 실행 방법
- 경로: `/Users/jiwoo/Desktop/healing-village`
- 구성: `client/` (Vite + React + react-three-fiber), `server/` (Node + Socket.io), `unity-client/` (Unity 프로젝트, 아직 본격 작업 안 함)
- 실행:
  ```
  cd server && npm start      # localhost:3001
  cd client && npm run dev    # localhost:5173
  ```
- 둘 다 떠 있어야 정상 작동.

## 기술 스택
- 클라이언트: React, @react-three/fiber, @react-three/drei, @react-three/postprocessing (Bloom/Vignette), Socket.io-client, **three-mesh-bvh**
- 서버: Express + Socket.io, 플레이어 상태(x,y,z,rotY,nickname,appearance)를 **메모리에만** 저장 (영속성 없음). 집 데이터(`items`, `wallColors`, `floorColors`, 위치/스타일)는 SQLite(`server/data.db`)에 저장됨 — 이건 영속적.
- 3D 에셋 파이프라인: **Blender MCP**로 직접 Blender를 조작해서 지형/모델 생성·수정 → `.glb`로 export → `client/public/models/`에 복사

## Blender MCP 연동 (새 세션에서 끊겨있을 수 있음)
- `mcp-for-blender` 애드온을 Blender에 설치, Poly Haven 라이브러리 켜둔 상태. 애드온 버전이 서버보다 뒤처져 있다는 경고가 뜨는데(protocol 19 vs 22), 기능엔 지장 없음 — 업데이트하려면 `uvx mcp-for-blender update`.
- 연결이 끊겼으면: Blender 실행 → N패널 → "MCP for Blender" 탭 → "Start/Connect" 확인
- **여전히 중요**: Blender 파일이 **한 번도 저장(.blend)된 적 없음**. 지형 편집은 전부 메모리에서만 존재하고 날아감. 결과물은 매번 `client/public/models/terrain.glb`로 export 해두니 게임 자체는 멀쩡하지만, **추가로 지형을 더 수정하려면 이 문서를 보고 처음부터 재현하거나 Blender 파일을 저장해두는 습관을 들일 것**.
- Blender 오브젝트 구조: `DV_Terrain`이 실제로 쓰이는 지형 오브젝트. 씬에 집(`HouseVariantRed2` 등), 나무(`Tree_*`), 이번에 불러온 Hilbre 동굴 스캔 등 **총 1651개 오브젝트**가 같이 들어있는 공용 파일임 — 작업할 때 반드시 `DV_Terrain`을 **복제(copy)**해서 그 복제본에서만 작업하고, 원본은 절대 건드리지 않을 것. 작업 끝나면 복제본·임시 오브젝트는 꼭 지우고 `bpy.ops.outliner.orphans_purge`로 정리해서 원래 1651개로 되돌려놓을 것 (이번 세션에 이 패턴을 반복적으로 지킴, 계속 유지할 것).

## 지금까지 구현된 것 (2026-12-14 세션까지)
> 아래 1~7번은 지난 세션 내용 그대로 — 자세한 내용(지형 크랙 수정, 겨울 텍스처 베이크, 호수 분지, 나무 성능 튜닝 등 함정 포함)은 git 히스토리의 이전 버전 PROGRESS.md 또는 이 파일 하단 "예전 세부 기록" 참고. 요약만:

1. **월드/지형**: Sketchfab Death Valley 스캔(`DV_Terrain`), 가로/세로 1400m·높이 173m, 겨울 눈 텍스처(경사+높이 기반 Mix 셰이더로 베이크), 쉼터→호수 트레일 오버레이, 분지를 깎은 얼어붙은 호수.
2. **캐릭터**: 로우폴리 Blender 캐릭터, 피부/옷/모자 색 런타임 교체.
3. **멀티플레이**: 소켓 기반, 영속성 없음.
4. **집(House.jsx)**: 전환되는 별도 공간. **이번 세션에 대폭 발전함 — 아래 섹션 참고.**
5. **카메라**: 3인칭, `OrbitControls` target만 갱신, `CameraGroundClamp`로 바닥 충돌 방지.
6. **이동**: WASD, 카메라 방향 기준, `e.code` 사용(한글 입력 호환).
7. **숲/나무**: `tree.glb` 클럼프, `three-mesh-bvh`로 레이캐스트 가속, 애니메이션 15%만 재생.

---

## 이번 세션(2026-12-15~18)에 새로 한 것

### A. 집 꾸미기 — 왼쪽 사이드바 UI 전면 개편
- 기존: 화면 하단에 한 줄로 늘어선 꾸미기 패널 (가독성 나쁨).
- 변경: `artifact-design` 스킬로 HTML 목업 먼저 승인받은 뒤 `House.jsx` + `App.css`에 실제 반영.
- 구조: `<aside className="house-sidebar">` — 헤더(눈에 띄는 "← 맵으로 돌아가기" 버튼 포함, 사이드바가 기존 HUD의 "마을로 나가기" 버튼을 가려버려서 추가함) + 아코디언 4개(벽 색/바닥 색/가구/벽 장식) + 선택 시 뜨는 context-bar(회전/크기조절/삭제) + 하단 저장/삭제 버튼.
- 새 CSS 토큰 시스템: `--wood-*`, `--parchment-*`, `--accent` 등 (`App.css` 상단 `:root`).
- 영화 포스터 기능은 사진 기능과 겹쳐서 **완전히 삭제함** (관련 state/함수/JSX 전부 제거 확인함).
- 플로팅 팝업(음반검색/사진/네온사인 입력창, `.record-search`)은 사이드바(300px)에 안 가리게 `left: 312px`로 옮김.

### B. 뷰포트 꽉 차게 — 스크롤바/잘림 버그 수정
- 원인: Vite 스타터 템플릿의 `#root { width:1126px; margin:0 auto; border-inline:... }` 잔재가 `.scene-wrap`의 `100vw/100vh`와 충돌 → 가로 스크롤 발생, 오른쪽 HUD 패널이 화면 밖으로 밀려남.
- `client/src/index.css`에서 `html,body{margin:0;width:100%;height:100%;overflow:hidden;}` + `#root{width:100%;height:100%;}`로 교체. 확인됨(스크롤 없음).

### C. 동굴 시스템 (이번 세션 제일 큰 작업, 여러 번 갈아엎음)

**최종 상태**: 산 3곳(동/북/남)에 **실제로 지형(`terrain.glb`)을 뚫어서** 만든 동굴. 가짜 상자로 흉내낸 게 아니라 Blender boolean으로 진짜 터널을 팠고, 그 결과를 다시 export해서 `client/public/models/terrain.glb`로 교체함.

#### 현재 지오메트리 사양 (`client/src/Cave.jsx`의 `CAVES` 배열과 반드시 동기화되어 있어야 함)
```js
export const CAVES = [
  { id: "cave-east",  x: 507.362,  z: -315.175, nx: 0.342,  nz: -0.9397, floorY: 42.445, T1: 18, TOTAL: 34, W2: 30, H2: 24, arch: true  },
  { id: "cave-north", x: -341.812, z: 85.005,   nx: -0.9848, nz: 0.1736, floorY: 28.343, T1: 33, TOTAL: 50, W2: 26, H2: 24, arch: false },
  { id: "cave-south", x: -278.0,   z: -610.0,   nx: -1.0,    nz: 0.0,    floorY: 35.297, T1: 34, TOTAL: 50, W2: 30, H2: 24, arch: false },
];
```
- 좌표는 three.js 게임 월드 좌표(x,z), `nx,nz`는 입구가 바라보는 바깥 방향(정규화된 벡터).
- **2단계 구조**: 입구 통로(폭 `W1=17`, 높이 `H1=14`, 고정)가 `T1` 깊이만큼 이어지다가, 그 안쪽으로 폭 `W2`/높이 `H2`의 훨씬 큰 방이 `TOTAL` 깊이까지 이어짐. 입구를 통로보다 처음부터 크게 뚫으면 산 표면을 뚫고 나가버려서(바위가 그만큼 안 두꺼움) 이렇게 2단계로 나눔 — **각 산마다 "그 깊이까지 실제로 암석이 있는지" Blender에서 직접 레이캐스트로 검증한 뒤 수치를 정함** (아래 "검증 방법" 참고).
- 동굴 위치는 "봉우리 높이의 약 30~35%" 지점(산 중턱 아래쪽)으로, 정상 근처가 아님. 각 산의 봉우리 좌표에서 아래로 걸어 내려가며(gradient descent) 찾음.
- `cave-east`만 `arch: true` — 입구 모양이 사각 박스가 아니라 **계단식으로 쌓은 박스로 흉내낸 둥근 아치**(`client/src/Cave.jsx`에 설명 주석 있음). north/south는 아직 사각 박스 입구임. **사용자가 "괜찮으면 나머지도 적용" 여부를 아직 결정 안 함 — 다음 세션에서 물어볼 것.**

#### 동굴 관련 파일
- `client/src/Cave.jsx` — `CAVES` 배열(동굴 스펙), `caveZones`/`caveWallColliders` 등록(바닥 높이·충돌), 조명, 돌 장식(`Rocks`, arch 동굴은 `dense=true`라 훨씬 많고 큼), 입구 바위 프롭(`EntranceRock`).
- `client/src/world.js` — `caveZones`/`caveWallColliders`(배열), `caveFloorHeightAt`/`effectiveGroundHeightAt`(동굴 안에서는 지형 레이캐스트 대신 동굴 바닥 높이 사용), `blockedByCaveWalls`, `clampCameraInCave`(3인칭 카메라가 동굴 벽을 못 뚫고 나가게 클램프).
- `client/src/Scene.jsx` — `CaveSystem` 마운트, `CameraCaveClamp` 컴포넌트, **동굴 나침반 UI**(`<div className="cave-compass">`, 가장 가까운 동굴까지 8방위+거리 표시, 20m 이내로 가면 자동으로 사라짐 — 동굴이 스폰에서 300~700유닛씩 떨어져 있어서 안내 없이는 못 찾음).
- `client/public/models/terrain.glb` — 동굴 3개가 실제로 뚫린 최종 지형. **백업 파일 4개가 같은 폴더에 남아있음 (`terrain.glb.bak` ~ `.bak4`) — 결과물에 만족하면 지워도 됨, 안 지워도 게임엔 지장 없음(그냥 디스크 용량).**
- `client/public/models/caveEntranceRock.glb` — 아래 "Hilbre 동굴 스캔" 참고.

#### 입구 바위 디테일 — Hilbre Island 동굴 스캔 활용
- 사용자가 `/Users/jiwoo/Downloads/hilbre_cave.glb`(실사 포토그래메트리 스캔, 1980년대 Hilbre Island 해안 동굴, 원본 폴리곤 450만 개·166MB)를 참고 레퍼런스로 제공함.
- 작업: Blender로 불러와서(44개 메쉬 조각으로 분할돼 있음) 입구/통로로 보이는 부분만 크롭 → 6만 폴리곤으로 decimate → `client/public/models/caveEntranceRock.glb`로 export.
- `Cave.jsx`의 `EntranceRock` 컴포넌트가 이 glb를 로드해서 각 동굴 입구에 배치(scale 0.75). **처음엔 입구 바깥 허공에 떠 있는 것처럼 보이는 문제가 있었음** → 산 쪽으로 당겨 넣는(`cave.x - cave.nx * offset`) 음수 오프셋으로 수정, `arch:true` 동굴은 더 깊이(6)·높이(7) 당겨서 아치 윗부분에 걸치게 함.
- 참고용 Hilbre 스캔 전체를 가볍게 미리볼 수 있는 뷰어를 한 번 만들어서 아티팩트로 공유했었음 (`hilbre_cave_preview.glb`, 9만 폴리곤 버전) — 지금은 임시 산출물이라 다시 만들 필요 생기면 재생성해야 함, 저장 안 해둠.

#### 이번 작업에서 겪은 중요 버그/교훈 (다음에 동굴을 더 고치거나 늘릴 때 꼭 참고)

1. **충돌 영역 회전 공식에 부호 버그가 있었음.** `world.js`의 `toLocal`/`pushOutOfHouses` 스타일 `toWorld` 헬퍼는 three.js 자체의 그룹 회전(local+Z가 `(sinθ,cosθ)` 방향을 향함)과 **반대로 뒤집힌(mirrored) 회전 컨벤션**을 씀. 그래서 시각적 렌더링(`rotY = atan2(nx,nz)`, three.js 컨벤션 맞음)과 충돌 계산(`toLocal` 기반)에 **같은 rotY를 쓰면 회전각이 작을 때는 우연히 맞고(동쪽 동굴, nx가 작아서) 회전각이 크면(북/남쪽 동굴) 완전히 엉뚱한 곳을 가리킴**. 해결: 충돌/존 계산에만 `rotY = atan2(-nx, nz)`(부호 반전)를 쓰고, 시각적 렌더링은 원래 `atan2(nx,nz)` 유지. `Cave.jsx`에 이 설명 주석이 달려있음 — 지우지 말 것.
2. **Boolean 커터 메쉬가 바닥 면 하나가 빠져서 non-manifold였음.** 수작업으로 아치 단면(프로필)을 만들어 압출할 때, 옆면 루프를 `range(n-1)`로만 돌려서 마지막 점(`n-1`)과 첫 점(`0`)을 잇는 "바닥" 면 하나를 빼먹음 → boolean 결과가 일부 구간에서만 먹히는 이상한 현상. `bm.edges`를 돌며 `e.is_manifold`가 전부 `True`인지, `bm.calc_volume(signed=True)`가 말이 되는 양수인지 **커터를 쓰기 전에 항상 검증할 것**.
3. **(미해결) Blender 5.3의 EXACT boolean 솔버가 특정 회전각 + 복잡한(subdivide/노이즈 displace 적용된) 커터 조합에서 아무 말 없이 실패함.** 폴리곤 수는 바뀌는데 실제로는 아무것도 안 뚫림. 박스만 단순하게 쓰면(subdivide/displace 없이) 항상 안정적으로 먹힘. 아치 모양을 울퉁불퉁한 노이즈로 깎으려던 시도는 이 버그 때문에 포기하고, **지금은 "계단식으로 쌓은 평범한 박스 여러 개"로만 아치를 흉내내는 방식**으로 타협함. 근본 원인은 못 찾음 — 나중에 다시 시도한다면 Blender를 최신 버전으로 업데이트해보거나(`get_addon_status(update=True)`), `MANIFOLD` 솔버를 시도해볼 것(이번엔 전체 메쉬가 통째로 날아가서 실패했었음, 원인 불명).
4. **"뚫렸는지" 검증 방법 — 위에서 아래로 쏘는 레이캐스트 높이 비교는 틀린 방법임.** 동굴이 산 깊숙이 묻혀있으면, 그 지점 위쪽 지형 표면은 당연히 훨씬 높은 봉우리 쪽으로 이어지기 때문에 "위에서 쏜 레이가 원래 지형 높이와 똑같이 나옴"이 정상이고 버그가 아님 (이 세션에서 이걸로 몇 번 혼란스러워함). **올바른 검증법**: 특정 지점에서 위로(또는 아래로) 레이를 쏴서 **교차 횟수의 홀짝(parity)**을 세는 것 — 홀수면 그 지점은 고체 내부, 짝수면 빈 공간. 이 방법으로만 "진짜로 비었는지" 신뢰성 있게 확인 가능.
5. **Blender↔게임 좌표 변환**: `blender_world.x = game.x`, `blender_world.y = -game.z`, `blender_world.z(높이) = game.y`. (glTF export가 "+Y Up"으로 Blender Z-up을 변환하는 컨벤션 + 이 프로젝트의 지형 오브젝트는 object-level 2배 스케일이 `matrix_world`에 이미 들어있음 — 항상 `obj.matrix_world`를 통해서 좌표 변환할 것, local 좌표 그대로 쓰면 스케일이 안 맞음.)

#### 아직 남은 것 / 다음에 결정할 것
- **north/south 동굴에도 계단식 아치 입구를 적용할지 결정 대기 중** (east만 테스트 적용됨, 사용자 확인 아직 안 받음).
- **`client/src/world.js`의 `SPEED`가 테스트 때문에 `4`에서 `14`로 임시로 올라가 있음.** 주석(`// TEMP: ... revert to 4 once everything's done.`)이 달려있으니 테스트 다 끝나면 `4`로 되돌릴 것.
- **`client/src/world.js`의 기본 스폰 위치(`localPlayerPos`)가 동쪽 동굴 앞으로 임시로 옮겨져 있음.** 원래 값: `{ x: 80, y: 0, z: 10, rotY: 0 }`. 주석(`// TEMP: spawn moved next to the test cave...`)이 달려있으니 확인 끝나면 되돌릴 것.
- 동굴 안쪽 깊은 곳에서 가끔 3인칭 카메라가 벽에 살짝 끼이는 경우 있음 (`clampCameraInCave`의 margin 값 튜닝 여지 있음, 치명적이진 않음).
- north 동굴은 입구 바로 앞 2유닛 정도 아주 좁은 구간이 완전히는 안 뚫려있음 (거의 안 보일 정도 — 알려진 경미한 흠).
- `client/public/models/`에 백업 terrain.glb 4개(`.bak`~`.bak4`) 정리 여부 결정.

### D. Unity CLI / Unity skills (방금 설치, 아직 미사용)
- `npx skills add Unity-Technologies/skills`로 공식 Unity skill 39개를 설치함 (`.agents/skills/` 아래, Claude Code용으로 심볼릭 링크됨). 목록: `unity-cli`, `new-unity-project`, `build-live-game`, `edit-terrain`, `create-ui`, `light-scene` 등 — 전부 Unity 에디터/프로젝트를 다루는 범용 스킬.
- `unity` CLI 자체는 아직 설치 안 됨 (`unity auth login` 시도했을 때 `command not found`). 설치 명령:
  ```bash
  curl -fsSL https://unity.com/install.sh | bash
  ```
  설치 후 새 셸 열어야 PATH에 잡힘. 그 다음 `unity auth login`으로 로그인.
- 이걸 왜 설치했는지(= `unity-client` 폴더를 본격적으로 작업할 계획인지, 아니면 다른 이유인지)는 다음 세션에서 사용자에게 확인할 것 — 이번 세션엔 설치만 하고 실제 Unity 작업은 아직 안 들어감.

---

## 알려진 이슈 / 메모 (누적)
- glTF 복잡 재질은 반드시 Blender에서 단일 텍스처로 bake 후 export.
- Blender MCP로 `bpy.ops.*` 오퍼레이터(특히 bake, export, join)를 쓸 때 컨텍스트 이슈(선택/숨김 상태)로 자주 실패함.
- `public/models/`에 안 쓰는 glb 파일 몇 개 남아있음 (나무 에셋 3개 — 이전 세션 메모, + 이번 세션 terrain.glb 백업 4개), 정리하려면 수동 삭제.
- CC-BY 라이선스 크레딧 — 현재 쓰는 에셋 기준:
  > This work is based on "Tree Animate" by RandyGF, licensed under CC-BY-4.0.
  (Hilbre Island 동굴 스캔도 출처 라이선스 확인해서 크레딧에 추가할 것 — 이번 세션에 라이선스 표기를 안 챙겼음, 다음에 확인 필요.)

## 다음에 할 일 (로드맵)

### Phase 1 — 기반 작업
1. **계정/저장 시스템 설계** — 여전히 닉네임만 있고 플레이어 영속성 없음 (집 데이터는 저장됨).

### Phase 2 — 이미 있는 것으로 바로 되는 것
2. **등산 콘텐츠** — 쉼터→호수 트레일 로직을 산 정상까지 확장 (이전 세션 메모 그대로 유효).
3. **썰매 타기**
4. **낚시/얼음낚시**

### Phase 3 — 새 구조물 필요
5. **케이블카**
6. ~~동굴 탐험~~ → **완료함 (이번 세션). "씬 전환 패턴" 대신 지형에 실제로 터널을 뚫는 방식으로 구현됨 — 위 "C. 동굴 시스템" 참고.** 다음 단계는 north/south 아치 적용 여부 결정 + 동굴 안쪽 콘텐츠(보물상자, 장식 등) 추가 검토.

### Phase 4 — 가장 큰 작업
7. **집 꾸미기** — UI는 이번 세션에 크게 개선됨(사이드바). 백엔드 저장은 이미 있음. 가구/벽장식 종류 더 늘리는 건 계속 확장 가능.
8. **비행기/헬기 비행**

### 기타 작게 남은 것
- 이동 속도(`SPEED`) 임시로 14로 올라가 있음 — 테스트 후 4로 복구.
- 스폰 위치 임시로 동쪽 동굴 앞으로 이동함 — 테스트 후 `{x:80,y:0,z:10,rotY:0}`으로 복구.
- north/south 동굴 아치 적용 여부 결정.
- Unity CLI 설치 + 로그인, `unity-client` 폴더 작업 방향 확인.
- 눈 내리는 파티클 효과 (미구현).
- 쉼터 지붕 눈 쌓임/고드름, 모닥불 디테일 (미구현).
- 2번째 랜드마크 (케이블카 정상 지점과 묶어서).
