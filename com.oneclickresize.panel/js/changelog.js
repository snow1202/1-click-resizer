// Changelog shown by the panel's "Changelog" button — newest first, a few
// short lines per version. publish.sh refuses to release a version that has
// no entry here, so add one BEFORE running it.
window.RSZ_CHANGELOG = [
  { v: "1.17.0", date: "2026-12-16", notes: [
    "Thêm nút APP · Applovin: nhân bản y nguyên sequence (mọi size), tên gốc + đuôi \"Applovin\"",
    "Tự xếp vào Bin Timeline › Applovin › vN; đã có bản cùng tên thì bỏ qua",
    "Sửa lỗi: bỏ tick ô 16:9 của GG giờ được nhớ sau khi mở lại panel"
  ] },
  { v: "1.16.0", date: "2026-12-09", notes: [
    "MTG: tạo thêm sequence khung 1920×1080 (30fps) chứa bản 4:5 ở V1/A1, fit to frame",
    "Khung đặt tên M_Brand_vX_1920x1080, xếp cùng Bin với bản 4:5 — chỉ việc thêm ảnh 2 bên",
    "GG: thêm ô tick 16:9 — khung 1920×1080 \"… 16x9 GG\" chứa bản 4:5 GG, fit to frame"
  ] },
  { v: "1.15.1", date: "2026-12-09", notes: [
    "MTG: đặt tên theo rule Mintegral M_Brand_VideoID_size, vd M_SoftyGrace_v1.1_1080x1350",
    "Bỏ [tên người] và chữ thêm sau version; \"vid\" đổi thành \"v\"; bản sao nguồn 4:5 cũng theo rule này"
  ] },
  { v: "1.15.0", date: "2026-12-09", notes: [
    "Thêm nút MTG · Mintegral: tạo 1 bản 4:5, đuôi tên \"4x5 Mintegral\"",
    "Nguồn đã là 4:5 thì tạo bản sao y nguyên; xếp vào Bin Timeline › Mintegral › vN"
  ] },
  { v: "1.14.0", date: "2026-11-26", notes: [
    "GG: nhận nguồn 16:9, resize sang 1:1 (giữ scale nền, text canh guide 1:1)",
    "Nguồn 16:9 chỉ hiện ô 1:1; đổi đuôi 16x9 thành 1x1 GG"
  ] },
  { v: "1.13.0", date: "2026-11-12", notes: [
    "GG: tick được cả ratio của sequence nguồn (vd 9:16) để tạo bản sao y nguyên",
    "Bản sao không resize, chỉ đổi tên đuôi GG và xếp vào Bin Google"
  ] },
  { v: "1.12.1", date: "2026-10-07", notes: [
    "Bấm vào dòng kết quả: mở đúng sequence vừa tạo (thay vì chọn Bin)"
  ] },
  { v: "1.12.0", date: "2026-10-07", notes: [
    "Thêm nút Changelog cạnh số version",
    "Bấm vào từng dòng kết quả để chọn đúng Bin của dòng đó",
    "Resize nhiều version một lúc: liệt kê mọi Bin đã xếp vào"
  ] },
  { v: "1.11.2", date: "2026-10-07", notes: [
    "Sửa lỗi ENGINE ERR của bản 1.11.1"
  ] },
  { v: "1.11.1", date: "2026-10-07", notes: [
    "Bin version mới ưu tiên kiểu v22",
    "Facebook: chọn tầng vN có nhiều Bin nhất (bản đang phát triển)",
    "Bin nền tảng mới đặt tên theo quy ước của project (GG hay Google…)"
  ] },
  { v: "1.11.0", date: "2026-10-07", notes: [
    "Tự xếp sequence mới vào Timeline › Google / Facebook / Pinterest › v22",
    "Tự tạo Bin nếu chưa có và chọn sẵn Bin đó sau khi resize"
  ] },
  { v: "1.10.3", date: "2026-09-11", notes: [
    "Hiện tên sequence đầy đủ, bỏ mã RSZ-A17F"
  ] },
  { v: "1.10.2", date: "2026-09-11", notes: [
    "Đọc được ratio của mọi sequence (2:3, 16:9…)"
  ] },
  { v: "1.10.1", date: "2026-09-11", notes: [
    "Ẩn ô tick trùng ratio của sequence nguồn"
  ] },
  { v: "1.10.0", date: "2026-09-11", notes: [
    "Thêm chế độ FB (9:16 ⇄ 4:5)",
    "Tick chọn size muốn tạo",
    "Chú thích chuyển sang hover, chọn màu giao diện trong Settings"
  ] },
  { v: "1.9.2", date: "2026-08-28", notes: [
    "Nhận diện text tạo bằng Type tool để canh theo guide"
  ] },
  { v: "1.9.1", date: "2026-08-25", notes: [
    "Chuyển nơi phát hành sang repo snow1202"
  ] },
  { v: "1.9.0", date: "2026-08-19", notes: [
    "Resize hàng loạt mọi sequence đang chọn"
  ] },
  { v: "1.8.1", date: "2026-08-19", notes: [
    "Sequence mới nằm cùng Bin với sequence gốc",
    "Settings lưu 1 lần, dùng cho mọi project"
  ] },
  { v: "1.8.0", date: "2026-08-11", notes: [
    "Tách 2 chế độ GG (Google) và PIN (Pinterest 2:3)"
  ] },
  { v: "1.7.9", date: "2026-07-23", notes: [
    "Giữ nguyên scale video nền khi resize"
  ] },
  { v: "1.7.8", date: "2026-07-23", notes: [
    "Cài bằng 1 dòng Terminal, hết lỗi \"Move to Trash\""
  ] },
  { v: "1.7.5", date: "2026-07-20", notes: [
    "Canh text theo đường guide; logo giữ nguyên để chỉnh tay"
  ] },
  { v: "1.5.0", date: "2026-07-20", notes: [
    "Resize sequence đang chọn ở Project panel"
  ] },
  { v: "1.4.0", date: "2026-07-17", notes: [
    "Bản phát hành đầu tiên kèm bộ cài 1-click"
  ] }
];
