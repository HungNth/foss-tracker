# Đặc tả yêu cầu: GitHub FOSS Release & Update Tracker + New Tab Extension

> **Ngày lập tài liệu:** 2026-12-04  
> **Mục đích:** Đặc tả đầy đủ yêu cầu để triển khai tại một repository riêng: tự động thu thập cập nhật các repo FOSS trên `github.com` (cả danh sách tự điền và repo đã Star) theo chu kỳ 2–3 tiếng/lần bằng GitHub Actions, xuất ra file `data.json` chuẩn dùng chung cho **Web Dashboard tĩnh** và **Browser Extension New Tab** (tương tự `daily.dev`).  
> **Tài liệu nghiên cứu nền:** [github-foss-release-tracking.md](./github-foss-release-tracking.md)

---

## 1. Tổng quan & Mục tiêu

### 1.1. Bài toán cần giải quyết
- Theo dõi tập trung các ứng dụng/thư viện FOSS trên `github.com` từ hai nguồn: **danh sách repo tự điền** và **các repo đã Star**.
- Phân loại theo **Group** và sắp xếp theo **mức độ ưu tiên (Priority)** để các công cụ quan trọng luôn nằm ở vị trí dễ nhìn nhất, không bị trôi lẫn với hàng trăm repo khác.
- Không cần kiểm tra liên tục tốn tài nguyên — chỉ cần chạy định kỳ **2–3 tiếng/lần** (có thể bấm chạy tay khi cần).
- Giải quyết điểm mù của các tool chỉ bắt Release: nếu repo **không có Release và không có Tag**, hệ thống phải tự động lấy **thời điểm và nội dung Commit mới nhất** trên nhánh mặc định (hoặc nhánh cấu hình).
- Tách biệt hoàn toàn **lớp thu thập dữ liệu (`data.json`)** khỏi **lớp hiển thị**, để một file dữ liệu duy nhất phục vụ được nhiều công cụ cùng lúc: Web Dashboard, Browser Extension New Tab kiểu `daily.dev`, Glance (`custom-api`), Flow Launcher, hoặc script CLI.

### 1.2. Đối tượng tiêu thụ dữ liệu (Consumers)
1. **Consumer 1 — Web Dashboard tĩnh:** Chạy trực tiếp trên GitHub Pages, xem được trên cả PC và điện thoại.
2. **Consumer 2 — Browser Extension New Tab (Manifest V3):** Thay trang Tab mới của trình duyệt (giống `daily.dev`), mở tức thì nhờ cache cục bộ và đồng bộ trạng thái "đã xem" giữa các máy.
3. **Consumer mở rộng (tương lai):** Bất kỳ tool nào đọc HTTP JSON (Glance widget, Flow Launcher plugin, script `winget`/`scoop` cục bộ).

---

## 2. Kiến trúc hệ thống

### 2.1. Sơ đồ luồng dữ liệu

```mermaid
flowchart TD
    Cfg["config.yaml (Groups, Priority, Custom Repos, Stars Sync)"] --> GHA["GitHub Actions (cron 2-3h + workflow_dispatch)"]
    Stars["GitHub API: Starred Repos"] --> GHA
    GHA -->|"Batch GraphQL API (Release -> Tag -> Commit)"| Collector["Collector Script"]
    Collector -->|"Xuat JSON chuan"| Pages["GitHub Pages Artifact (data.json + Web UI)"]
    Pages -->|"HTTPS GET (CORS open)"| WebUI["Consumer 1: Web Dashboard"]
    Pages -->|"Background Alarm + Cache"| Ext["Consumer 2: New Tab Extension (Manifest V3)"]
    Pages -->|"Optional JSON"| Other["Consumer 3: Glance / Flow Launcher / CLI"]
```

### 2.2. Chiến lược lưu trữ & Deploy sạch lịch sử Git
- **Không commit `data.json` trực tiếp lên nhánh `main`:** Tránh tạo hàng nghìn commit tự động làm bẩn lịch sử code.
- **Cách khuyến nghị:** Dùng `actions/deploy-pages` để build và publish thư mục đầu ra (gồm `index.html`, assets của Web Dashboard và `data.json`) trực tiếp lên **GitHub Pages** sau mỗi lần chạy workflow.
- *(Tùy chọn thay thế)* Nếu cần đọc qua `raw.githubusercontent.com` hoặc tách riêng dữ liệu, đẩy vào một orphan branch `data` (force-update 1 commit duy nhất).

### 2.3. Chế độ hiển thị (Public vs. Private)
- **Public GitHub Pages (Khuyên dùng):**
  - `data.json` truy cập trực tiếp qua `https://<username>.github.io/<repo>/data.json`, mặc định hỗ trợ CORS để Extension gọi thẳng mà **không cần nhúng token vào trình duyệt**.
  - Ràng buộc đi kèm: `exclude_private: true` phải là mặc định để không làm lộ tên/thông tin các repo private bạn đã Star lên file công khai.
- **Private Repo / Restricted Access:**
  - Nếu danh sách theo dõi là riêng tư, có thể lưu `data.json` ở private repo/branch (hoặc GitHub Pages của gói trả phí) và cấu hình **Fine-Grained PAT** quyền chỉ đọc (`Contents: Read-only`) trong trang Settings của Extension.

---

## 3. Yêu cầu chức năng chi tiết

### 3.1. Quản lý danh sách & cấu hình (`config.yaml`)

File cấu hình đặt ở root repository để người dùng chỉnh sửa nhanh trực tiếp trên GitHub Web hoặc IDE:

- **Khai báo `groups`:**
  - `id`: định danh duy nhất (slug, VD: `core`, `dev-tools`, `ai-agents`, `stars`).
  - `name`: tên hiển thị trên Dashboard & Extension.
  - `order`: số thứ tự ưu tiên hiển thị của group (nhỏ hơn đứng trước).
  - `color` *(tùy chọn)*: mã màu nhấn (hex hoặc tên token) và `description` *(tùy chọn)*.
- **Khai báo `repos` (Danh sách tự điền):**
  - `repo`: dạng `owner/name` (bắt buộc).
  - `group`: tham chiếu tới `groups[].id`.
  - `priority`: mức ưu tiên số nguyên (`1` = High / Cần cập nhật ngay, `2` = Medium, `3` = Low).
  - `track_mode` *(tùy chọn, mặc định `auto`)*: `auto` | `release` | `tag` | `commit` (cho phép ép theo dõi commit dù repo có tag cũ không còn dùng).
  - `include_prereleases` *(tùy chọn, mặc định `false`)*: có lấy bản pre-release hay không.
  - `branch` *(tùy chọn)*: ghi đè nhánh theo dõi commit (mặc định dùng `defaultBranchRef` của repo).
  - `update_cmd` *(tùy chọn)*: lệnh cập nhật nhanh trên máy (VD: `winget upgrade ...`, `scoop update ...`, `mise up ...`).
  - `note` *(tùy chọn)*: ghi chú cá nhân về công cụ đó.
- **Cấu hình đồng bộ `stars`:**
  - `enabled`: `true` | `false`.
  - `default_group`: group mặc định cho các repo lấy từ Stars (VD: `stars`).
  - `default_priority`: mặc định `3` (Low) để không lấn át danh sách tự điền ưu tiên cao.
  - `exclude_private`: mặc định `true` (bắt buộc bỏ qua repo private khi xuất `data.json` public).
  - `exclude_repos`: danh sách `owner/name` muốn bỏ qua dù đã Star.
- **Quy tắc khử trùng lặp (Deduplication):**
  - Nếu một repo vừa có trong `stars` vừa được khai báo thủ công trong `repos`, **bản ghi trong `repos` luôn thắng** (`group`, `priority`, `track_mode`, `update_cmd`, `note` lấy theo cấu hình thủ công) và `source` ghi nhận `"custom+starred"` (hoặc `"custom"`), tuyệt đối không xuất hiện 2 lần.

**Ví dụ `config.yaml` mẫu:**

```yaml
schedule_hours: 3

stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
  exclude_repos:
    - some-user/archived-experiment

groups:
  - id: core
    name: "Core Apps (Windows)"
    order: 1
    color: "#ef4444"
  - id: dev
    name: "Dev & CLI Tools"
    order: 2
    color: "#3b82f6"
  - id: ai
    name: "AI & Agents"
    order: 3
    color: "#8b5cf6"
  - id: stars
    name: "GitHub Stars"
    order: 99
    color: "#6b7280"

repos:
  - repo: Devolutions/UniGetUI
    group: core
    priority: 1
    update_cmd: "winget upgrade MartiCliment.UniGetUI"
  - repo: jdx/mise
    group: dev
    priority: 1
    update_cmd: "mise self-update"
  - repo: owner/no-release-tool
    group: ai
    priority: 2
    track_mode: auto
    note: "Repo chỉ đẩy code lên main, không tạo release"
```

---

### 3.2. Bộ thu thập dữ liệu (Collector & GitHub Actions)

- **Lịch chạy (Schedule):**
  - Tự động qua `on.schedule` với biểu thức `cron: "0 */3 * * *"` (mỗi 3 tiếng, hoặc `"0 */2 * * *"` nếu muốn 2 tiếng; chấp nhận độ trễ queue tự nhiên vài phút của GitHub Actions).
  - Hỗ trợ `on.workflow_dispatch` để chạy cập nhật ngay lập tức từ giao diện GitHub Actions hoặc khi sửa `config.yaml` (`on.push` trên file cấu hình).
- **Truy vấn bằng GitHub GraphQL API:**
  - Dùng `POST https://api.github.com/graphql` với alias theo lô **50–100 repo mỗi request** để giữ mức tiêu thụ API cực thấp (vài điểm mỗi lần chạy, rất xa giới hạn 5,000 points/giờ).
  - Nếu bật `stars.enabled`, dùng phân trang (`starredRepositories(first: 100, after: ...)`) hoặc `GET /user/starred` để lấy toàn bộ danh sách Star trước khi gộp với `repos`.
- **Chuỗi fallback bắt buộc cho `track_mode: auto`:**
  1. **Release mới nhất** (`releases`, lọc bỏ draft và lọc pre-release theo `include_prereleases`) → đặt `latest.kind = "release"`.
  2. Nếu không có Release → **Git Tag mới nhất** sắp xếp theo thời gian commit của tag (`refs(refPrefix: "refs/tags/", ...)` lấy `target.committedDate` hoặc `tagger.date`) → đặt `latest.kind = "tag"`.
  3. Nếu không có cả Release lẫn Tag → **Commit mới nhất** trên nhánh cấu hình/mặc định (`defaultBranchRef.target.history(first: 1)`) → đặt `latest.kind = "commit"`, `latest.label` là short SHA (7 ký tự), `latest.title` là dòng đầu commit message, `latest.published_at` là `committedDate` chính xác tới giây (ISO-8601).
- **Thông tin bổ sung cho mọi repo:**
  - Luôn lấy thêm `default_branch_commit` (commit mới nhất kể cả khi repo đã có Release) để người dùng biết dự án còn đang hoạt động ngầm hay đã dừng commit.
  - Luôn lấy cờ `isArchived` (`archived`), `stargazerCount` (`stars`), `primaryLanguage`, `description`, `url`.
- **Cô lập lỗi từng repo (Fault Isolation):**
  - Nếu 1 repo bị xóa, đổi tên sang private, hoặc bị DMCA/404, Collector **không được crash toàn bộ job**. Thay vào đó, ghi nhận `status: "error"` và thông điệp ngắn trong `error` cho riêng repo đó (ưu tiên giữ lại metadata cũ nếu có hoặc đánh dấu rõ trên UI).

---

### 3.3. Schema chuẩn cho `data.json` (Contract cho mọi Consumer)

Mọi Consumer (Web Dashboard, New Tab Extension, tool ngoài) phụ thuộc vào cấu trúc cố định dưới đây. Cần giữ ổn định tên field và `schema_version`:

```json
{
  "schema_version": 1,
  "generated_at": "2026-12-04T09:00:00Z",
  "schedule_hours": 3,
  "stats": {
    "total_repos": 42,
    "by_kind": {
      "release": 28,
      "tag": 6,
      "commit": 8
    },
    "errors": 0
  },
  "groups": [
    {
      "id": "core",
      "name": "Core Apps (Windows)",
      "order": 1,
      "color": "#ef4444"
    }
  ],
  "repos": [
    {
      "full_name": "Devolutions/UniGetUI",
      "description": "UniGetUI: The Graphical Interface for your package managers",
      "html_url": "https://github.com/Devolutions/UniGetUI",
      "stars": 27500,
      "language": "C#",
      "archived": false,
      "group": "core",
      "priority": 1,
      "source": "custom+starred",
      "note": null,
      "update_cmd": "winget upgrade MartiCliment.UniGetUI",
      "latest": {
        "kind": "release",
        "label": "v2026.3.6",
        "title": "UniGetUI 2026.3.6",
        "published_at": "2026-12-02T14:20:00Z",
        "url": "https://github.com/Devolutions/UniGetUI/releases/tag/2026.3.6",
        "is_prerelease": false
      },
      "default_branch_commit": {
        "sha": "a1b2c3d",
        "message": "chore: bump dependencies",
        "committed_at": "2026-12-03T18:10:00Z",
        "url": "https://github.com/Devolutions/UniGetUI/commit/a1b2c3d"
      },
      "status": "ok",
      "error": null
    },
    {
      "full_name": "owner/no-release-tool",
      "description": "Example tool without tags or releases",
      "html_url": "https://github.com/owner/no-release-tool",
      "stars": 420,
      "language": "TypeScript",
      "archived": false,
      "group": "ai",
      "priority": 2,
      "source": "custom",
      "note": "Repo chỉ đẩy code lên main, không tạo release",
      "update_cmd": null,
      "latest": {
        "kind": "commit",
        "label": "9f8e7d6",
        "title": "feat: add streaming parser",
        "published_at": "2026-12-04T07:45:12Z",
        "url": "https://github.com/owner/no-release-tool/commit/9f8e7d6",
        "is_prerelease": false
      },
      "default_branch_commit": {
        "sha": "9f8e7d6",
        "message": "feat: add streaming parser",
        "committed_at": "2026-12-04T07:45:12Z",
        "url": "https://github.com/owner/no-release-tool/commit/9f8e7d6"
      },
      "status": "ok",
      "error": null
    }
  ]
}
```

- **Chuẩn thời gian:** Tất cả timestamp (`generated_at`, `published_at`, `committed_at`) phải ở định dạng **ISO-8601 UTC (`...Z`)** để client tự quy đổi sang múi giờ địa phương (như `Asia/Ho_Chi_Minh`).
- **Tùy chọn xuất kèm:** Có thể xuất thêm `feed.xml` (Atom) cạnh `data.json` nếu muốn kết nối thêm các RSS reader sẵn có mà không tốn thêm lượt gọi API.

---

### 3.4. Giao diện Web Dashboard tĩnh (Consumer 1 — GitHub Pages)

- **Bố cục theo Group & Priority:**
  - Hiển thị các Group theo đúng thứ tự `group.order` (dạng thanh chuyển tab/sidebar hoặc các section xếp tầng).
  - Trong mỗi Group, mặc định sắp xếp theo **`priority` tăng dần (`1 → 2 → 3`)**, cùng mức priority thì **`latest.published_at` mới nhất lên đầu**.
  - Có nút chuyển nhanh chế độ xem **"Mới cập nhật gần đây (Toàn bộ)"** sắp xếp thuần theo thời gian giảm dần (tùy chọn giữ ưu tiên hoặc gộp phẳng) để lướt nhanh xem vài tiếng qua có gì mới.
- **Nhận diện trực quan:**
  - Badge phân biệt rõ loại cập nhật: `Release` (xanh lá), `Tag` (xanh dương), `Commit` (tím/xám), kèm badge phụ `Pre-release`, `Archived` (cảnh báo repo đã ngừng phát triển), `Error`.
  - Hiển thị thời gian tương đối (*"2 giờ trước"*, *"3 ngày trước"*) và hover vào xem ngày giờ đầy đủ theo giờ máy.
  - Hiển thị thời điểm quét gần nhất (`generated_at`) ở header để biết dữ liệu mới tới đâu.
- **Bộ lọc & Tìm kiếm:**
  - Lọc nhanh theo: Group, Priority (`P1`/`P2`/`P3`), Loại (`Release`/`Tag`/`Commit`), Trạng thái (`Chỉ hiện chưa xem`), Khoảng thời gian (`24h` / `7 ngày` / `30 ngày` / `Tất cả`).
  - Thanh tìm kiếm tức thì theo `full_name`, `description`, `note`.
- **Tương tác phục vụ cập nhật nhanh:**
  - Đánh dấu **"Đã xem" (Mark as seen)** cho từng repo hoặc cả group (lưu `repo -> latest.label` vào `localStorage`); bất kỳ repo nào có `latest.label` khác bản đã xem sẽ được tô nổi bật (chấm/viền "NEW").
  - Nút **Copy lệnh cập nhật** 1-click nếu repo có `update_cmd`.
  - Bấm vào phiên bản/tiêu đề để mở thẳng trang Release notes / Tag / Commit trên GitHub trong tab mới.

---

### 3.5. Browser Extension New Tab kiểu `daily.dev` (Consumer 2 — Manifest V3)

- **Kiến trúc Extension:**
  - Sử dụng **Manifest V3** (`chrome_url_overrides: { "newtab": "newtab.html" }`), viết bằng web standard/TypeScript nhẹ để tương thích **Chrome, Edge, Brave** (Chromium) và dễ port sang **Firefox**.
- **Nguồn dữ liệu & Tốc độ mở tab 0ms:**
  - Khi mở Tab mới, giao diện đọc ngay bản cache từ **`chrome.storage.local`** → render tức thì không có màn hình loading trắng.
  - Background Service Worker dùng **`chrome.alarms`** để tự fetch lại `data.json` định kỳ (mặc định 60 phút/lần hoặc cấu hình 30–180 phút) + nút **Refresh** thủ công trên UI.
  - Có thể kiểm tra `ETag` hoặc `generated_at` để bỏ qua việc ghi đè storage nếu `data.json` chưa có đợt build mới.
- **Đồng bộ trạng thái đa thiết bị:**
  - Lưu vào **`chrome.storage.sync`**:
    - URL `data.json` (và tùy chọn token chỉ đọc nếu dùng nguồn private).
    - Bản đồ phiên bản đã xem (`seen_map`: `{ "owner/repo": "v1.2.3" }`) — giới hạn chỉ lưu repo đã tương tác hoặc dùng key rút gọn để nằm gọn trong hạn mức `chrome.storage.sync` (100 KB tổng / 8 KB mỗi item).
    - Tùy chọn giao diện (Dark/Light theme, chế độ Card kiểu `daily.dev` hay bảng Compact, các group đang ghim/ẩn).
- **Trải nghiệm kiểu `daily.dev`:**
  - **Khu vực "Mới cập nhật / Ưu tiên cao" trên cùng:** Gom các repo `Priority 1` hoặc vừa có phiên bản chưa xem nổi bật ở hàng đầu.
  - **Sidebar trái gọn gàng:** Chuyển nhanh giữa *My Feed (Ưu tiên)*, *Tất cả theo thời gian*, và từng *Group*; hiển thị badge đếm số repo có cập nhật chưa xem trong mỗi group.
  - **Card thông tin cô đọng:** Tên repo + icon/màu group + badge `Release`/`Tag`/`Commit` + version/short SHA + dòng mô tả/commit headline + thời gian tương đối + nút copy `update_cmd` + nút ✓ *Đã xem*.
  - **Phím tắt nhanh:** `/` để nhảy vào ô tìm kiếm, `r` để làm mới dữ liệu, `Esc` để xóa bộ lọc; có nút nhỏ mở nhanh Bookmarks hoặc trang mặc định trình duyệt khi cần.

---

## 4. Yêu cầu phi chức năng & Bảo mật

1. **Chi phí vận hành = 0đ:** Chạy hoàn toàn trên GitHub Actions (free tier cho repo public hoặc quota miễn phí đủ lớn cho cron 3 tiếng/lần trên repo private) và GitHub Pages.
2. **Bảo mật Token & Dữ liệu riêng tư:**
   - Nếu bật `stars.enabled`, PAT dùng để đọc danh sách Stars của tài khoản chỉ lưu trong **GitHub Actions Secrets** (`STARS_TOKEN`), cấp quyền tối thiểu (chỉ đọc public/starred repos).
   - Mặc định `exclude_private: true` để tránh vô tình đưa tên hoặc commit message của repo private vào `data.json` công khai.
   - Không hardcode bất kỳ secret nào trong mã nguồn Web UI hay gói Extension.
3. **An toàn hiển thị (XSS Prevention):**
   - Dữ liệu từ repo bên ngoài (`description`, release `title`, commit `message`) phải được escape/render dưới dạng text thuần trước khi đưa vào DOM của Web Dashboard và Extension; mọi URL mở ngoài chỉ chấp nhận scheme `https://`.
4. **Tính mô-đun & Dễ bảo trì:**
   - Tách rõ thư mục trong repo mới (ví dụ: `collector/`, `web/`, `extension/`, `.github/workflows/`) để phần thu thập và phần hiển thị giao tiếp thuần túy qua `data.json`.

---

## 5. Lộ trình triển khai theo từng giai đoạn (Phased Delivery)

- **Giai đoạn 1 — Nền tảng dữ liệu (Core Pipeline):**
  - Thiết lập `config.yaml` + script Collector dùng GitHub GraphQL API (kèm logic fallback `Release → Tag → Commit` và gộp `stars`).
  - Thiết lập GitHub Actions chạy mỗi 3 tiếng + `workflow_dispatch`, xuất `data.json` hợp lệ lên GitHub Pages.
- **Giai đoạn 2 — Web Dashboard tĩnh:**
  - Xây dựng trang web tĩnh đọc `./data.json`, hỗ trợ Group, Priority, Filter, Search, Mark as seen (`localStorage`), Copy `update_cmd`.
  - Publish cùng đợt deploy GitHub Pages ở Giai đoạn 1.
- **Giai đoạn 3 — New Tab Browser Extension (Manifest V3):**
  - Dựng Extension đọc URL `data.json` từ GitHub Pages, cache `chrome.storage.local`, chạy `chrome.alarms`, đồng bộ trạng thái đã xem qua `chrome.storage.sync`, giao diện thẻ/list kiểu `daily.dev`.
  - Đóng gói load unpacked để dùng trực tiếp trên Chrome/Edge (tùy chọn publish lên store sau).
- **Giai đoạn 4 — Mở rộng tùy chọn (Optional):**
  - Xuất kèm `feed.xml` (Atom) từ `data.json`.
  - Tích hợp gửi push notification qua `ntfy` / Telegram **chỉ cho repo Priority 1** khi có release mới.
  - Kết nối thêm consumer như Glance `custom-api` hoặc plugin Flow Launcher.

---

## 6. Tiêu chí nghiệm thu (Acceptance Criteria)

- **Giai đoạn 1:**
  - [ ] Workflow GitHub Actions chạy thành công theo lịch (`cron`) và khi kích hoạt tay (`workflow_dispatch`).
  - [ ] Kiểm thử đủ 3 loại repo: (1) có Release chính thức → `kind: "release"`; (2) chỉ có Tag → `kind: "tag"`; (3) không có Release/Tag → `kind: "commit"` kèm `published_at` đúng thời điểm commit mới nhất.
  - [ ] Repo xuất hiện ở cả danh sách Star và danh sách thủ công không bị trùng lặp và giữ đúng `group`/`priority` thủ công.
  - [ ] Repo private đã Star không xuất hiện trong `data.json` khi `exclude_private: true`.
  - [ ] Một repo không tồn tại/404 chỉ làm repo đó có `status: "error"`, phần còn lại của `data.json` vẫn xuất bình thường.
- **Giai đoạn 2:**
  - [ ] Web Dashboard mở được trên GitHub Pages, các group xếp đúng `order`, item trong group xếp đúng `priority` rồi đến thời gian mới nhất.
  - [ ] Đánh dấu "Đã xem" được lưu lại sau khi reload trang; khi `data.json` có version/SHA mới hơn bản đã xem thì tự động nổi bật lại.
- **Giai đoạn 3:**
  - [ ] Mở Tab mới trên Chrome/Edge hiển thị dữ liệu ngay lập tức từ cache cục bộ (< 100ms, không nháy loading chờ mạng).
  - [ ] Extension tự cập nhật `data.json` ngầm theo chu kỳ cấu hình mà không yêu cầu reload thủ công.
  - [ ] Trạng thái "Đã xem" và cấu hình hiển thị được lưu trong `chrome.storage.sync`.
