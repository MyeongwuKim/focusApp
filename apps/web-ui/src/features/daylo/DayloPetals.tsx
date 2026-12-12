/** Pop과 스타일 미리보기가 함께 쓰는 네 잎 심볼이다. */
export function DayloPetals() {
  return (
    <>
      {[0, 90, 180, 270].map(angle => (
        <path key={angle} transform={`rotate(${angle} 18 18)`}
          d="M17.1 16.4C13.6 14.6 11.7 11.3 12.1 7.8C12.5 4 15.4 1.8 18.8 2.2C22.2 2.6 24 5.7 22.7 8.5C21.6 10.9 17.5 11.7 17.1 16.4Z" />
      ))}
    </>
  );
}
