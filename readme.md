# Dynmap Web カスタマイズガイド

このドキュメントでは、Dynmap の Web インターフェースをカスタマイズする方法を説明します。

---

## カスタム要素の追加方法

### 推奨: `document.body` に追加

Leaflet のコントロールシステム（`L.Control`）は `L.CRS.Simple` との相性問題があるため、
**`document.body` に直接追加する方法**が最も安定しています。

```javascript
// 新しい要素を作成
var myElement = document.createElement('div');
myElement.id = 'my-custom-element';
myElement.style.cssText = 'position: fixed; bottom: 10px; left: 10px; z-index: 9999;';
myElement.textContent = 'Hello!';

// bodyに追加（これが最も安定）
document.body.appendChild(myElement);
```

**ポイント:**
- `position: fixed` で画面に固定
- `z-index: 9999` で他の要素より前面に表示
- `document.body.appendChild()` で追加