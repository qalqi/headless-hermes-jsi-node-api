// Nitro Modules on headless Hermes: the JavaScript an app would write, with `NitroModulesProxy` (what
// `NitroModules` from react-native-nitro-modules wraps) in place of the React Native import.
const math = NitroModulesProxy.createHybridObject('Math');
console.log('type:', math.name);
console.log('pi:', math.pi);
console.log('add(10, 32):', math.add(10, 32));
console.log(math.greet('headless Hermes'));
// A callback returning void is asynchronous in Nitro: its calls come back through the Dispatcher, after this turn.
const seen = [];
math.each(3, (i) => seen.push(i));
console.log('each, same turn:', seen.join(',') || '(none yet)');
setTimeout(() => console.log('each, next turn:', seen.join(',')), 0);
console.log('hasHybridObject(Math):', NitroModulesProxy.hasHybridObject('Math'));
math.slowSquare(12, 50).then((v) => {
  console.log('slowSquare(12) resolved on the pool:', v);
  console.log('is a Promise:', math.slowSquare(1, 0) instanceof Promise);
});
