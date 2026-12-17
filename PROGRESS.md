# healing-village 진행 상황 정리 (세션 인계 문서)

마지막 업데이트: 2026-12-14. 이전 세션들 내용을 이번 세션 작업으로 전면 재작성함.

## 게임 컨셉
- 동물의 숲 느낌의 힐링 게임. 친구들끼리 만나서 캐릭터로 돌아다니며 채팅.
- 지금은 **겨울 테마** (눈 덮인 산, 얼어붙은 호수).
- 앞으로 이 하나의 맵 위에서 여러 콘텐츠(등산/썰매/낚시/케이블카/동굴/비행/집 꾸미기)를 즐기는 "테마파크형 오픈월드"로 확장할 계획. 로드맵은 맨 아래 참고.
- 플랫폼: 웹 먼저, 이후 앱 확장 예정.

## 프로젝트 위치 & 실행 방법
- 경로: `/Users/jiwoo/Desktop/healing-village`
- 구성: `client/` (Vite + React + react-three-fiber), `server/` (Node + Socket.io)
- 실행:
  ```
  cd server && npm start      # localhost:3001
  cd client && npm run dev    # localhost:5173
  ```
- 둘 다 떠 있어야 정상 작동.

## 기술 스택
- 클라이언트: React, @react-three/fiber, @react-three/drei, @react-three/postprocessing (Bloom/Vignette), Socket.io-client, **three-mesh-bvh**(이번 세션에 추가, 아래 참고)
- 서버: Express + Socket.io, 플레이어 상태(x,y,z,rotY,nickname,appearance)를 **메모리에만** 저장 (영속성 없음 — 로드맵의 "계정/저장 시스템" 항목 참고)
- 3D 에셋 파이프라인: **Blender MCP**로 직접 Blender를 조작해서 지형/모델 생성·수정 → `.glb`로 export → `client/public/models/`에 복사

## Blender MCP 연동 (새 세션에서 끊겨있을 수 있음)
- `mcp-for-blender` 애드온을 Blender에 설치, Poly Haven/Sketchfab 라이브러리 켜둔 상태
- 연결이 끊겼으면: Blender 실행 → N패널 → "MCP for Blender" 탭 → "Start/Connect" 확인
- **중요**: 이번 세션 동안 Blender 파일이 **한 번도 저장(.blend)된 적 없음** (`bpy.data.filepath`가 계속 비어있었음). 즉 Blender를 껐다 켜면 지금까지의 모든 지형 편집(크랙 수정, 겨울 텍스처, 호수 분지, 2배 스케일 등)이 **메모리에서만 존재**하고 날아감. 다행히 결과물은 전부 `client/public/models/terrain.glb`로 export 해뒀기 때문에 게임 자체는 멀쩡하지만, **지형을 추가로 더 수정하려면 이 PROGRESS.md를 보고 처음부터 다시 재현하거나, Blender 파일을 저장해두는 습관을 들일 것**.
- Blender 오브젝트 구조 참고: `DV_Terrain`이 실제로 쓰이는 지형 오브젝트(원본 Sketchfab Death Valley 스캔). `Terrain`이라는 또 다른(디시메이션+베이크) 오브젝트가 있었으나 **사용자가 폐기 요청해서 삭제함** — 더 이상 없음, 헷갈리지 말 것.

## 지금까지 구현된 것

### 1. 월드/지형 (`DV_Terrain`)
- Sketchfab Death Valley 실사진측량 지형 원본을 그대로 사용 (CC0).
- **스케일: 가로/세로 1400m, 높이 173m** (이번 세션에 기존 700m/86m에서 2배로 키움 — Blender에서 `obj.scale=(2,2,2)`로 설정 후 export, 글TF 노드에 scale 그대로 베이크됨).
- 쉼터 위치: `SHELTER_POS = [80, 0]` (게임 좌표, 2배 스케일 반영됨). `Scene.jsx`의 `WORLD_SCALE=2` 상수 기준으로 다른 좌표들도 다 스케일됨.
- **지형 크랙(하늘색 틈) 버그와 수정 과정** (중요, 재발 가능성 있음):
  - 처음엔 지형에 맵 안쪽까지 하늘색 틈이 보이는 버그가 있었음. 원인은 **T-junction 크랙**: 디시메이션된 인접 메쉬 패치끼리 정점이 정확히 안 맞물려서 생긴 가느다란 틈 (진짜 구멍이 아니라 레이스터라이징 아티팩트). 총 12,652개 발견.
  - 해결: 각 크랙의 양 끝 정점을 중심점으로 merge(zip)하는 방식으로 전부 닫음. 최종적으로 지도 가장자리(진짜 perimeter)만 open edge로 남기고 나머지는 전부 제거.
  - 중간에 `bmesh.ops.holes_fill`은 거의 효과 없었고, `remove_doubles`(merge by distance)와 `pointmerge`(정점 중심점으로 합치기)가 실제로 먹힌 방법이었음.
- **겨울 눈 텍스처** (이번 세션에 새로 만듦):
  - 기존 재질(`material_0.001`)의 Base Color 텍스처는 그대로 두고, **경사(slope, Geometry Normal.Z) + 높이(height) 기반으로 흰 눈 색을 섞는 Mix 셰이더 그래프**를 추가 → Emission 노드로 우회해서 Cycles `EMIT` 베이크 → 새 이미지(`Terrain_Winter_Albedo_v2`)로 구워서 Base Color 교체.
  - 노이즈 텍스처로 눈/바위 경계선에 자연스러운 지터를 줌.
  - 경사 임계값(Map Range From Min/Max)은 처음 0.6~0.92였다가, "더 하얗게" 요청으로 **0.35~0.72로 완화**함 (완만한 경사까지 눈 덮임, 제일 가파른 절벽만 바위 노출).
  - **쉼터→호수 길(트레일)**: 같은 그래프에 벡터수학 노드로 "두 점 사이 선분까지의 거리" 계산 → 그 거리가 가까우면 옅은 다진눈(packed-snow) 색(`0.80,0.78,0.74`)을 덮어씌우는 오버레이 추가. 폭 약 4.4m(half 2.2 + edge 2.0), 쉼터(40,0)→호수(87.63,-27.5) **Blender 로컬 좌표** 기준 (2배 스케일 전 좌표, export 시 스케일이 알아서 곱해짐).
  - **베이크 관련 흔한 함정 (여러 번 겪음, 꼭 읽을 것)**:
    1. 베이크 bake 전에 `obj.hide_get()`이 True면 `bpy.ops.object.bake`가 "유효한 선택된 오브젝트 없음" 에러로 실패함 → 반드시 `obj.hide_set(False)` 먼저.
    2. 베이크 실패 시 재시도하면서 `bpy.data.images.new("이름", ...)`을 또 호출하면 이름이 이미 존재해서 `이름.001`로 새로 생성됨 → 실수로 옛날(빈/검은) 이미지를 계속 참조하게 되는 버그 발생했었음. **베이크 전에 기존 이미지가 있으면 `bpy.data.images.remove()`로 지우고 새로 만들 것**.
    3. 베이크용으로 Material Output의 Surface를 Emission 노드로 임시 연결했다가 베이크 후 복구할 때, "복구 전 링크"를 변수로 캡처해두는 방식은 **직전 시도가 실패해서 이미 Emission으로 바뀌어있던 상태를 "원래 상태"로 착각**해서 캡처하는 버그를 냄 (Surface가 영원히 Emission에 남아 export 시 `emissiveTexture`만 있고 `baseColorTexture`가 없는 깨진 머티리얼이 나왔음). **"복구"는 저장된 변수에 의존하지 말고 항상 명시적으로 `links.new(bsdf.outputs['BSDF'], out_node.inputs['Surface'])`로 할 것**.
    4. glTF exporter는 **오브젝트/이미지 이름에 붙은 점(`.004` 등)을 export 시 제거**함 (`Background_Tree_Atlas.004` → `Background_Tree_Atlas004`). 코드에서 이름으로 찾을 때 점 없는 버전으로 찾아야 함.
    5. export 전에 대상 오브젝트만 보이게/선택되게 해야 함 (`hide_set`/`select_set` 루프 + `use_visible=True`로 export) — 다른 오브젝트가 섞여 나가거나, 반대로 숨겨진 오브젝트라 export가 안 되는 경우 둘 다 겪었음.
- **얼어붙은 호수**: 쉼터에서 지형이 자연적으로 가장 평평/낮은 지점을 자동 탐색(레이캐스트 스캔)해서 찾음 → Blender 로컬 좌표 `(87.63, -27.5)` 부근, 해당 영역은 폴리곤이 너무 성겨서 **먼저 세분화(subdivide, cuts=5)** 한 뒤에 반경 19m/깊이 1.35m 코사인 falloff로 분지를 깎음. 게임 좌표로는 `LAKE_POS = [175.26, -0.97, 55]` (2배 스케일 반영).
  - 호수 위에는 Blender 에셋이 아니라 **Three.js `<circleGeometry>` + `meshStandardMaterial`** 로 만든 간단한 반투명 얼음 평면(`Ice` 컴포넌트, `Scene.jsx`)을 얹음. 처음에 유리 굴절(`transmission`) 효과를 넣었다가 **매 프레임 추가 렌더패스 때문에 심하게 느려져서 뺐음** — 얼음/유리 느낌 재질은 `transmission` 쓰지 말 것, 그냥 `transparent+opacity`로 충분함.

### 2. 캐릭터
- Blender로 직접 만든 로우폴리 캐릭터: `Char_Root/Char_Body/Char_Head/Char_Hat` 노드 구조, 재질 3개(`CharSkin`/`CharOutfit`/`CharHat`) 런타임 색상 교체 가능.
- `Shared.jsx`의 `Character` 컴포넌트가 glb 불러와 clone 후 머티리얼도 clone해서 색 입힘.
- 로그인 화면(`App.jsx`)에서 피부색/옷색/모자 on-off+색 선택 가능.

### 3. 멀티플레이
- 서버가 `players` 객체에 소켓별 상태 저장, `join`/`move`/`chat`/`disconnect` 이벤트로 동기화. **영속성 없음** (서버 재시작하면 다 날아감, 계정 개념도 없음).

### 4. 집 (House.jsx)
- "내 집으로" 버튼으로 전환되는 별도의 작은 방 — 아직 가구/꾸미기 기능 없음, 솔로 공간.

### 5. 카메라
- 3인칭 추적. `OrbitControls`의 `target`만 매 프레임 갱신 (카메라 position을 직접 건드리면 깨짐 — `CameraRig` 참고).
- **카메라 바닥 충돌 방지**: `CameraGroundClamp` 컴포넌트가 `OrbitControls` *뒤에* 마운트되어서, 매 프레임 카메라의 실제 x,z 위치에서 지형 높이를 레이캐스팅해 카메라 y가 그보다 낮으면 끌어올림.
- 마우스로 거의 수직까지 올려다볼 수 있도록 `maxPolarAngle = Math.PI - 0.1`.
- `maxDistance = 1000` (맵이 2배 커지면서 같이 늘림).

### 6. 이동
- `Shared.jsx`의 `Me`: WASD 입력 → `localPlayerPos` 갱신 → 지형 레이캐스팅(`groundHeightAt`)으로 Y 높이 맞춤.
- **WASD는 카메라가 보는 방향 기준**으로 동작 (카메라 forward/right 벡터로 이동 벡터 계산, 월드 축 고정 아님).
- **이동 버그였던 것**: `onKey`가 `e.key`(키보드 레이아웃 의존)로 WASD를 판별해서 한글 입력 소스가 켜져 있으면 안 먹혔음 → `e.code`(물리적 키 위치)로 바꿔서 해결.
- `SPEED = 4` — **맵이 2배 커졌는데 속도는 그대로**. 체감 느려졌을 가능성 높음, 사용자에게 물어보고 올릴지 결정할 것.

### 7. 숲/나무 (`Scene.jsx`, 꽤 많은 시행착오 있었음)
- **최종 상태: 나무는 `tree.glb`("Tree Animate", RandyGF, CC-BY-4.0) 하나만 사용.** 다른 나무 에셋(`tree_lowpoly.glb`, `trees_and_bush.glb`, `forest_pack.glb`)은 전부 코드에서 제거됐지만 **파일은 `public/models/`에 아직 남아있음** (삭제 권한 문제로 못 지움 — 필요 없으면 수동 삭제 가능, 용량 차지만 함).
- 한 그루가 아니라 **3그루 클럼프 + 바람에 흔들리는 모프 애니메이션**(원본 Sketchfab 씬이 그렇게 구성됨).
- 배치: `WORLD_SCALE` 기준 격자(`GRID_STEP = 26*2 = 52`)로 맵 전체(`MAP_HALF_EXTENT = 330*2 = 660`)를 훑어서 `KEEP_RATE = 0.3` 확률로 심음. 쉼터(`SHELTER_CLEARANCE`)와 호수(`LAKE_RADIUS+4`) 주변은 제외.
- **나무가 공중에 뜨는 버그**: 여러 원인이 있었음
  1. 격자 반경이 지형 바깥으로 벗어나는 지점이 있었음 → `groundHeightOrNull`(지형 밖이면 `null` 반환)로 null인 자리는 아예 안 심도록 필터링.
  2. (지금은 제거된 다른 에셋들 한정) 임포트한 에셋의 피벗이 바닥이 아니라 모델 중앙에 있어서, 땅 높이에 맞춰도 절반이 파묻히거나 뜸 → `groundAlign()` 헬퍼가 clone의 실제 바운딩 박스 최저점을 계산해서 그만큼 들어올림. `TreeClump`에 적용돼 있고, 지금 쓰는 유일한 에셋이라 이 문제는 사실상 해결됨.
- **성능 (중요, 여러 번 튜닝함)**:
  - 숲 생성이 지형 높이를 구하려고 수천 번 레이캐스팅하는데, 지형이 가속구조 없는 22만 폴리곤 메쉬라 **탭이 완전히 멈추는** 문제가 있었음 → `three-mesh-bvh` 라이브러리로 `BufferGeometry.prototype.computeBoundsTree`를 패치하고, `World`에서 지형 로드 시 한 번 `geometry.computeBoundsTree()` 호출. **이 패치는 `Shared.jsx` 상단에 있고, 지우면 다시 느려짐.**
  - 나무마다 `AnimationMixer`(바람 애니메이션)를 다 돌리면 또 느려져서, **15%만 애니메이션 재생**하고 나머지는 정지 상태(`animate` prop).
  - 나무는 **그림자를 던지지 않음**(`castShadow=false`, `groundAlign()` 안에서 설정) — 수백 개가 shadow caster면 그 자체로 무거움.
  - 헤드리스 브라우저(Playwright)로 입력 반응 속도를 실측해서 밀도를 정함 — 대략 ~220개 클럼프(2배 스케일 전 기준, 격자도 같이 늘렸으니 지금도 비슷한 개수 유지됨) 선에서 안전함을 확인. **더 늘리면 다시 멈출 수 있음, 늘릴 땐 꼭 성능 재확인할 것.**

## 알려진 이슈 / 메모
- glTF 복잡 재질은 반드시 Blender에서 단일 텍스처로 bake 후 export.
- Blender MCP로 `bpy.ops.*` 오퍼레이터(특히 bake, export)를 쓸 때 컨텍스트 이슈(선택/숨김 상태)로 자주 실패함 — 위 "베이크 함정" 항목 참고.
- 헤드리스 브라우저(Playwright) 테스트가 이 세션 후반부에 꽤 불안정해짐 (같은 스크립트가 어떨 때는 통과하고 어떨 때는 임의 지점에서 멈춤) — 이 세션에서 테스트를 너무 많이 돌려서 머신이 무거워진 것일 수 있음. 새 세션에서는 괜찮을 가능성 높음.
- `public/models/`에 안 쓰는 glb 파일 3개 남아있음 (위 "숲/나무" 항목 참고), 정리하려면 수동 삭제.
- CC-BY 라이선스 크레딧 — 현재 쓰는 에셋 기준 다음 문구가 어딘가(크레딧 페이지 등)에 필요함:
  > This work is based on "Tree Animate" by RandyGF, licensed under CC-BY-4.0.
  (다른 나무 에셋들은 코드에서 제거됐지만 파일이 남아있으니, 완전히 지우기 전까지는 참고용으로 혹시 몰라 아래도 적어둠: "Low Poly Forest Tree Pack" by 99.Miles, "Trees and bush Pack LOWPOLY" by EFX, "Tree low poly lowpoly" by 00amza — 전부 CC-BY-4.0.)

## 다음에 할 일 (로드맵, 사용자와 논의한 순서)

### Phase 1 — 기반 작업 (제일 먼저)
1. **계정/저장 시스템 설계** — 지금은 닉네임만 있고 영속성이 전혀 없음. 집 꾸미기 등 "내 것"을 저장하는 기능을 하려면 먼저 결정해야 함.

### Phase 2 — 이미 있는 것으로 바로 되는 것
2. **등산 콘텐츠 — 등산로(트레일) 따라 등산**
   - 쉼터→호수 길에 이미 썼던 방식 재사용: Blender 셰이더에서 "지정한 두 점(또는 여러 점으로 된 경로) 사이 선분까지의 거리"로 다진눈 색을 입히는 오버레이 로직이 이미 구현돼 있음 (`PROGRESS.md` 위쪽 "쉼터→호수 길" 항목 참고). 이걸 **쉼터 → 산 정상까지 이어지는 더 긴 경로**로 확장하면 등산로 텍스처가 됨.
   - 직선 한 구간짜리 코드만 있어서, 여러 구간(쉼터→중턱→정상 등 waypoint 여러 개)을 따라가는 경로로 일반화해야 함 (각 구간별로 거리 계산 후 최솟값 취하는 식으로 확장 가능).
   - 정상에 "등산 완료" 인증 포인트(깃발 등) 추가.
   - 지형 자체는 이미 있어서 걸어서 올라가는 것 자체는 지금도 가능 — "등산로"라는 콘텐츠로 만들려면 위 텍스처 작업 + 정상 포인트만 더해지면 됨. 경사가 너무 가파른 구간은 등산로가 자연스럽게 지그재그로 우회하도록 경로를 설계할 것 (쉼터→호수 구간은 이미 평지라 신경 안 썼지만, 산 정상까지는 실제 지형 경사를 봐가며 waypoint를 잡아야 함).
3. **썰매 타기** — 눈 덮인 비탈 지형 그대로 활용, 썰매 모드 전환 + 경사 따라 가속/감속.
4. **낚시/얼음낚시** — 방금 만든 호수(`LAKE_POS`) 활용, 상호작용 키 + 미니게임.

### Phase 3 — 새 구조물 필요
5. **케이블카** — 쉼터 ↔ 산 정상(새 랜드마크) 연결. 정상 랜드마크 먼저 정해야 함.
6. **동굴 탐험** — `House.jsx`처럼 씬 전환 패턴 재사용 추천 (지형에 실제 터널 뚫는 것보다 훨씬 쉬움).

### Phase 4 — 가장 큰 작업
7. **집 꾸미기** — Phase 1 저장 시스템 이후.
8. **비행기/헬기 비행** — 손이 제일 많이 감, 맨 뒤.

### 기타 작게 남은 것
- 이동 속도(`SPEED`) 재조정 여부 확인 (맵 2배 커진 영향).
- 눈 내리는 파티클 효과 (분위기용, 아직 미구현).
- 쉼터 지붕 눈 쌓임/고드름, 모닥불 같은 디테일 (분위기용, 아직 미구현).
- 2번째 랜드마크 (케이블카 정상 지점과 자연스럽게 묶어서 같이 하면 됨).
